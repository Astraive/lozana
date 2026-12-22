import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { queryLqlEvents, type LqlQueryValue } from "@/lib/api/events";
import { isAbortError, LqlQueryError } from "@/lib/api/errors";
import { errorMessage } from "@/lib/page-logic";
import { onScopeInvalidation, shouldRetryQuery } from "@/lib/query-client";
import type { QueryResult } from "@/types/event";
import { isLqlIdentifier, type VisualQueryState } from "@/lib/lql/query-contract";
import { useAppStore, type AppState } from "@/stores/app.store";
import type { ExploreViewMode } from "@/stores/saved-queries.store";
import { timeRangeEquals, type TimeRange } from "@/lib/time-range";

function getCurrentQueryScopeRevision(): number {
  return typeof useAppStore.getState === "function"
    ? useAppStore.getState().queryScopeRevision
    : 0;
}

export const MAX_QUERY_TABS = 20;
export const QUERY_STORE_PERSIST_DEBOUNCE_MS = 300;
export const DEFAULT_TAB_QUERY = "from events | limit 100";

export interface DebouncedStorageController {
  storage: StateStorage;
  flush: () => void;
  hasPendingWrites: () => boolean;
}

export function createDebouncedLocalStorage(
  delayMs = QUERY_STORE_PERSIST_DEBOUNCE_MS
): DebouncedStorageController {
  const pendingWrites = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let boundPagehideTarget: EventTarget | null = null;

  const getBackend = (): Storage | undefined => {
    try {
      return typeof localStorage !== "undefined" ? localStorage : undefined;
    } catch {
      return undefined;
    }
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingWrites.size === 0) return;

    const entries = Array.from(pendingWrites.entries());
    pendingWrites.clear();

    const backend = getBackend();
    if (!backend) return;

    for (const [name, value] of entries) {
      try {
        backend.setItem(name, value);
      } catch {
        // Ignore QuotaExceededError or restricted storage so typing never throws
      }
    }
  };

  const ensurePagehideListener = () => {
    const target =
      typeof window !== "undefined" && typeof window.addEventListener === "function"
        ? window
        : null;
    if (target && target !== boundPagehideTarget) {
      target.addEventListener("pagehide", flush);
      boundPagehideTarget = target;
    }
  };

  ensurePagehideListener();

  const storage: StateStorage = {
    getItem: (name) => {
      if (pendingWrites.has(name)) {
        return pendingWrites.get(name) ?? null;
      }
      const backend = getBackend();
      if (!backend) return null;
      try {
        return backend.getItem(name);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      ensurePagehideListener();
      pendingWrites.set(name, value);
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(flush, delayMs);
    },
    removeItem: (name) => {
      pendingWrites.delete(name);
      const backend = getBackend();
      if (!backend) return;
      try {
        backend.removeItem(name);
      } catch {
        // Ignore storage removal errors
      }
    },
  };

  return {
    storage,
    flush,
    hasPendingWrites: () => pendingWrites.size > 0,
  };
}

const queryStorePersistence = createDebouncedLocalStorage(QUERY_STORE_PERSIST_DEBOUNCE_MS);

export function flushQueryStorePersistence(): void {
  queryStorePersistence.flush();
}

export interface QueryTab {
  id: string;
  title: string;
  query: string;
  isPinned?: boolean;
  activeView?: ExploreViewMode;
  connection?: string;
  isVisualMode?: boolean;
}

export type TabExecutionStatus = "idle" | "running" | "success" | "error";

export interface TabExecutionState {
  submittedQuery: string;
  executedQuery?: string;
  parameters?: Record<string, LqlQueryValue>;
  limit?: number;
  connection?: string;
  dataConnection?: string;
  timeRange?: TimeRange;
  status: TabExecutionStatus;
  data: QueryResult | null;
  pages?: QueryResult[];
  isFetchingNextPage?: boolean;
  nextPageError?: unknown | null;
  durationMs?: number;
  error: unknown | null;
  lastExecutedAt: number | null;
  requestSeq: number;
}

export const EMPTY_TAB_EXECUTION: TabExecutionState = {
  submittedQuery: "",
  status: "idle",
  data: null,
  pages: [],
  isFetchingNextPage: false,
  nextPageError: null,
  durationMs: undefined,
  error: null,
  lastExecutedAt: null,
  requestSeq: 0,
};

export interface QueryHistoryEntry {
  id: string;
  query: string;
  executedAt: string;
  durationMs: number;
  rowCount: number;
  connection?: string;
  error?: string;
}

/**
 * Stably sorts pinned tabs ahead of unpinned tabs while preserving relative order.
 */
export function orderTabs(tabs: QueryTab[]): QueryTab[] {
  const pinned: QueryTab[] = [];
  const unpinned: QueryTab[] = [];
  for (const tab of tabs) {
    if (tab.isPinned) {
      pinned.push(tab);
    } else {
      unpinned.push(tab);
    }
  }
  return [...pinned, ...unpinned];
}

/**
 * Returns true when a tab's current draft query or connection differs from its
 * last completed execution.
 */
export function isTabResultStale(
  tab: QueryTab | undefined,
  execution: TabExecutionState | undefined,
  fallbackConnection = "",
  draftQuery?: string,
): boolean {
  if (!tab || !execution) return false;
  if (execution.status === "idle" || execution.status === "running") return false;
  const submitted = execution.submittedQuery.trim();
  if (!submitted) return false;

  const effectiveQuery = (draftQuery ?? tab.query).trim();
  if (effectiveQuery !== submitted) return true;

  const effectiveConnection = (tab.connection ?? fallbackConnection).trim();
  const submittedConnection = (execution.connection ?? "").trim();
  return effectiveConnection !== submittedConnection;
}

export interface QuerySnippet {
  id: string;
  title: string;
  description: string;
  category: "HTTP & API" | "Errors & Panics" | "Performance" | "Tracing" | "Collector";
  query: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  query: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedQueryInput {
  name: string;
  query: string;
  description?: string;
}

export interface SavedQueryUpdate {
  name?: string;
  query?: string;
  description?: string;
}

export const PRESET_SNIPPETS: QuerySnippet[] = [
  {
    id: "err-rate-service",
    title: "Error Rate by Service",
    description: "Percentage and count of error/fatal events aggregated by service",
    category: "Errors & Panics",
    query: 'from events | where level = "error" or level = "fatal" | summarize event_count = count() by service | sort event_count desc',
  },
  {
    id: "slow-endpoints",
    title: "Slowest HTTP Routes (P95 Latency)",
    description: "P50, P95, and P99 response times grouped by route",
    category: "HTTP & API",
    query: 'from events | where route != "" | summarize event_count = count(), p50_duration_ms = p50(duration_ms), p95_duration_ms = p95(duration_ms), p99_duration_ms = p99(duration_ms) by route | sort p95_duration_ms desc | take 20',
  },
  {
    id: "http-status-breakdown",
    title: "HTTP Status Code Distribution",
    description: "Count of 2xx, 4xx, 5xx requests over time",
    category: "HTTP & API",
    query: "from events | where status_code > 0 | summarize event_count = count() by status_code, bin(timestamp, 5m) | sort bin asc",
  },
  {
    id: "unhandled-panics",
    title: "Unhandled Panics and Exceptions",
    description: "Events containing stack traces or panic error types",
    category: "Errors & Panics",
    query: 'from events | where error.type != "" or error.stack != "" | sort timestamp desc | take 50',
  },
  {
    id: "latency-timeseries",
    title: "P95 Latency Over Time (5m bins)",
    description: "Trendline of system latency percentiles",
    category: "Performance",
    query: "from events | summarize p50_duration_ms = p50(duration_ms), p95_duration_ms = p95(duration_ms), p99_duration_ms = p99(duration_ms) by bin(timestamp, 5m) | sort bin asc",
  },
  {
    id: "active-traces",
    title: "Recent Multi-Span Traces",
    description: "Traces sorted by root execution duration",
    category: "Tracing",
    query: 'from events | where trace_id != "" | summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id | sort max_duration_ms desc | take 50',
  },
  {
    id: "collector-throughput",
    title: "Ingest Volume by Service",
    description: "Total event count per service in the current window",
    category: "Collector",
    query: "from events | summarize event_count = count() by service | sort event_count desc",
  },
];

export const DEFAULT_PINNED_FACETS = [
  "service",
  "level",
  "environment",
  "kind",
  "status_code",
];

interface QueryStoreState {
  tabs: QueryTab[];
  activeTabId: string;
  history: QueryHistoryEntry[];
  tabExecution: Record<string, TabExecutionState>;
  tabVisualState: Record<string, VisualQueryState>;
  cachedAttributes: string[];
  cachedAttributesByConnection: Record<string, string[]>;
  cachedAttributesRevision: number | null;
  pinnedFacets: string[];
  savedQueries: SavedQuery[];
  discoveredAttributes: string[];
  discoveredAttributesRevision: number | null;

  // Tab actions
  addTab: (
    query?: string,
    title?: string,
    options?: { activeView?: ExploreViewMode; isVisualMode?: boolean; connection?: string }
  ) => string;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  updateActiveTabQuery: (query: string) => void;
  updateActiveTabConnection: (connection: string) => void;
  setTabActiveView: (id: string, activeView: ExploreViewMode) => void;
  setTabVisualMode: (id: string, isVisualMode: boolean) => void;
  setTabVisualState: (id: string, state: VisualQueryState | null) => void;
  renameTab: (id: string, title: string) => void;
  pinTab: (id: string) => void;

  // Execution actions
  executeTabQuery: (
    tabId: string,
    query: string,
    connection?: string,
    limit?: number,
    parameters?: Record<string, LqlQueryValue>,
    displayQuery?: string,
    timeRange?: TimeRange
  ) => Promise<void>;
  fetchNextTabPage: (tabId: string) => Promise<void>;
  cancelTabExecution: (tabId: string) => void;
  invalidateExecutionScope: () => void;
  invalidateTimeRangeExecutions: (expectedRange?: TimeRange) => void;

  // Facet & attribute actions
  togglePinFacet: (facetKey: string) => void;
  setDiscoveredAttributes: (attributes: string[], scopeRevision?: number) => void;

  // History actions
  addHistoryEntry: (entry: Omit<QueryHistoryEntry, "id" | "executedAt">) => void;
  clearHistory: () => void;

  // Session attribute cache tagged with the scope and effective connection that produced its rows
  cacheAttributesFromRows: (
    rows: Record<string, unknown>[],
    scopeRevision?: number,
    connection?: string
  ) => void;
  getCachedAttributes: (connection?: string, scopeRevision?: number) => string[];

  // Saved query actions
  addSavedQuery: (input: SavedQueryInput) => string;
  updateSavedQuery: (id: string, updates: SavedQueryUpdate) => void;
  deleteSavedQuery: (id: string) => void;

  // Quick getters
  getActiveQuery: () => string;
  getTabExecution: (tabId: string) => TabExecutionState;
}

const MAX_CACHED_ATTRIBUTES = 500;
let nextExecutionRequestSeq = 0;
let currentExecutionScopeVersion = 0;
const activeTabControllers = new Map<string, AbortController>();

function allocateExecutionRequestSeq(currentSeq = 0): number {
  nextExecutionRequestSeq = Math.max(nextExecutionRequestSeq, currentSeq) + 1;
  return nextExecutionRequestSeq;
}

function abortTabExecution(tabId: string): void {
  const controller = activeTabControllers.get(tabId);
  if (controller) {
    activeTabControllers.delete(tabId);
    controller.abort();
  }
}

function abortAllTabExecutions(): void {
  for (const controller of activeTabControllers.values()) {
    controller.abort();
  }
  activeTabControllers.clear();
}

export function normalizeConnectionScopeKey(connection?: string): string {
  return (connection ?? "").trim();
}

function resolveActiveTabAttributeConnectionKey(
  tabs: QueryTab[],
  activeTabId: string,
  tabExecution: Record<string, TabExecutionState>,
): string {
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  if (activeTab?.connection !== undefined) {
    return normalizeConnectionScopeKey(activeTab.connection);
  }
  const activeExec = activeTab ? tabExecution[activeTab.id] : undefined;
  if (activeExec && activeExec.status === "success") {
    return normalizeConnectionScopeKey(activeExec.dataConnection ?? activeExec.connection);
  }
  const activeDatabaseConnection =
    typeof useAppStore.getState === "function"
      ? useAppStore.getState().activeDatabaseConnection
      : undefined;
  return normalizeConnectionScopeKey(activeDatabaseConnection);
}

function selectActiveCachedAttributes(
  tabs: QueryTab[],
  activeTabId: string,
  tabExecution: Record<string, TabExecutionState>,
  cachedAttributesByConnection: Record<string, string[]>,
  cachedAttributesRevision: number | null,
): string[] {
  if (cachedAttributesRevision === null) return [];
  const activeConnectionKey = resolveActiveTabAttributeConnectionKey(
    tabs,
    activeTabId,
    tabExecution,
  );
  return cachedAttributesByConnection[activeConnectionKey] ?? [];
}

function getAppQueryScopeKey(state?: AppState): string {
  const resolved =
    state ?? (typeof useAppStore.getState === "function" ? useAppStore.getState() : undefined);
  if (!resolved) return "";
  return JSON.stringify([
    resolved.queryScopeRevision,
    resolved.collectorUrl,
    resolved.cortexUrl,
    resolved.apiKey,
    resolved.activeCollector,
    resolved.activeEnvironment,
    resolved.activeDatabaseConnection,
  ]);
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function getRetryDelayMs(attempt: number): number {
  if (import.meta.env.MODE === "test") return 0;
  return Math.min(1000 * 2 ** attempt, 4000);
}

const DEFAULT_TAB: QueryTab = {
  id: "tab-1",
  title: "Query 1",
  query: DEFAULT_TAB_QUERY,
  isPinned: false,
  activeView: "table",
  isVisualMode: false,
};

export const useQueryStore = create<QueryStoreState>()(
  persist(
    (set, get) => ({
      tabs: [DEFAULT_TAB],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
      cachedAttributes: [],
      cachedAttributesByConnection: {},
      cachedAttributesRevision: null,
      pinnedFacets: DEFAULT_PINNED_FACETS,
      savedQueries: [],
      discoveredAttributes: [],
      discoveredAttributesRevision: null,

      addTab: (query = "from events | limit 100", title, options) => {
        const currentTabs = get().tabs;
        const activeTabId = get().activeTabId;
        const nextTabs = [...currentTabs];
        const evictedIds: string[] = [];

        while (nextTabs.length >= MAX_QUERY_TABS) {
          const evictIndex = nextTabs.findIndex(
            (tab) => !tab.isPinned && tab.id !== activeTabId
          );
          if (evictIndex === -1) {
            return activeTabId;
          }
          const [evicted] = nextTabs.splice(evictIndex, 1);
          if (evicted) evictedIds.push(evicted.id);
        }

        const nextId = "tab-" + Math.random().toString(36).substring(2, 9);
        const existingTitles = new Set(nextTabs.map((tab) => tab.title));
        let tabCount = nextTabs.length + 1;
        while (existingTitles.has(`Query ${tabCount}`)) tabCount++;
        const newTab: QueryTab = {
          id: nextId,
          title: title || `Query ${tabCount}`,
          query,
          isPinned: false,
          activeView: options?.activeView ?? "table",
          ...(options?.connection !== undefined ? { connection: options.connection } : {}),
          isVisualMode: options?.isVisualMode ?? false,
        };
        set((s) => {
          const nextExecution = { ...s.tabExecution };
          const nextVisual = { ...s.tabVisualState };
          for (const evictedId of evictedIds) {
            abortTabExecution(evictedId);
            delete nextExecution[evictedId];
            delete nextVisual[evictedId];
          }
          const nextOrderedTabs = orderTabs([...nextTabs, newTab]);
          return {
            tabs: nextOrderedTabs,
            activeTabId: nextId,
            tabExecution: nextExecution,
            tabVisualState: nextVisual,
            cachedAttributes: selectActiveCachedAttributes(
              nextOrderedTabs,
              nextId,
              nextExecution,
              s.cachedAttributesByConnection,
              s.cachedAttributesRevision,
            ),
          };
        });
        return nextId;
      },

      closeTab: (id) => {
        const currentTabs = get().tabs;
        const target = currentTabs.find((t) => t.id === id);
        if (target?.isPinned) {
          return;
        }
        if (currentTabs.length <= 1) {
          abortAllTabExecutions();
          allocateExecutionRequestSeq();
          const resetTabs = [{ ...DEFAULT_TAB }];
          set((s) => ({
            tabs: resetTabs,
            activeTabId: "tab-1",
            tabExecution: {},
            tabVisualState: {},
            cachedAttributes: selectActiveCachedAttributes(
              resetTabs,
              "tab-1",
              {},
              s.cachedAttributesByConnection,
              s.cachedAttributesRevision,
            ),
          }));
          return;
        }

        abortTabExecution(id);
        const nextTabs = currentTabs.filter((t) => t.id !== id);
        let nextActiveId = get().activeTabId;
        if (nextActiveId === id) {
          nextActiveId = nextTabs[nextTabs.length - 1].id;
        }

        set((s) => {
          const nextExecution = { ...s.tabExecution };
          delete nextExecution[id];
          const nextVisual = { ...s.tabVisualState };
          delete nextVisual[id];
          return {
            tabs: nextTabs,
            activeTabId: nextActiveId,
            tabExecution: nextExecution,
            tabVisualState: nextVisual,
            cachedAttributes: selectActiveCachedAttributes(
              nextTabs,
              nextActiveId,
              nextExecution,
              s.cachedAttributesByConnection,
              s.cachedAttributesRevision,
            ),
          };
        });
      },

      setActiveTabId: (activeTabId) =>
        set((s) => ({
          activeTabId,
          cachedAttributes: selectActiveCachedAttributes(
            s.tabs,
            activeTabId,
            s.tabExecution,
            s.cachedAttributesByConnection,
            s.cachedAttributesRevision,
          ),
        })),

      updateActiveTabQuery: (query) => {
        const { activeTabId, tabs } = get();
        const activeTab = tabs.find((t) => t.id === activeTabId);
        if (activeTab && activeTab.query === query) return;
        set((s) => {
          const nextVisual = { ...s.tabVisualState };
          delete nextVisual[activeTabId];
          return {
            tabs: s.tabs.map((t) => (t.id === activeTabId ? { ...t, query } : t)),
            tabVisualState: nextVisual,
          };
        });
      },

      updateActiveTabConnection: (connection) => {
        const { activeTabId, tabs } = get();
        const activeTab = tabs.find((t) => t.id === activeTabId);
        if (activeTab && activeTab.connection === connection) return;
        set((s) => {
          const nextTabs = s.tabs.map((t) => (t.id === activeTabId ? { ...t, connection } : t));
          return {
            tabs: nextTabs,
            cachedAttributes: selectActiveCachedAttributes(
              nextTabs,
              activeTabId,
              s.tabExecution,
              s.cachedAttributesByConnection,
              s.cachedAttributesRevision,
            ),
          };
        });
      },

      setTabActiveView: (id, activeView) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === id ? { ...t, activeView } : t)),
        }));
      },

      setTabVisualMode: (id, isVisualMode) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === id ? { ...t, isVisualMode } : t)),
        }));
      },

      setTabVisualState: (id, state) => {
        set((s) => {
          const nextVisual = { ...s.tabVisualState };
          if (state === null) {
            delete nextVisual[id];
          } else {
            nextVisual[id] = state;
          }
          return { tabVisualState: nextVisual };
        });
      },

      renameTab: (id, title) => {
        const trimmed = title.trim();
        if (!trimmed) return;
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === id ? { ...t, title: trimmed } : t)),
        }));
      },

      pinTab: (id) => {
        set((s) => ({
          tabs: orderTabs(
            s.tabs.map((t) => (t.id === id ? { ...t, isPinned: !t.isPinned } : t))
          ),
        }));
      },

      invalidateExecutionScope: () => {
        currentExecutionScopeVersion += 1;
        allocateExecutionRequestSeq();
        abortAllTabExecutions();
        const state = get();
        if (
          Object.keys(state.tabExecution).length === 0 &&
          state.cachedAttributes.length === 0 &&
          Object.keys(state.cachedAttributesByConnection).length === 0 &&
          state.cachedAttributesRevision === null
        ) {
          return;
        }
        set({
          tabExecution: {},
          cachedAttributes: [],
          cachedAttributesByConnection: {},
          cachedAttributesRevision: null,
        });
      },

      invalidateTimeRangeExecutions: (expectedRange) => {
        const state = get();
        if (!expectedRange) {
          allocateExecutionRequestSeq();
          abortAllTabExecutions();
          if (Object.keys(state.tabExecution).length === 0) {
            return;
          }
          set({ tabExecution: {} });
          return;
        }

        const staleTabIds: string[] = [];
        for (const [tabId, exec] of Object.entries(state.tabExecution)) {
          if (exec.timeRange && !timeRangeEquals(exec.timeRange, expectedRange)) {
            staleTabIds.push(tabId);
          }
        }
        if (staleTabIds.length === 0) return;

        allocateExecutionRequestSeq();
        for (const tabId of staleTabIds) {
          abortTabExecution(tabId);
        }
        set((s) => {
          const nextExecution = { ...s.tabExecution };
          for (const tabId of staleTabIds) {
            delete nextExecution[tabId];
          }
          return { tabExecution: nextExecution };
        });
      },

      cancelTabExecution: (tabId) => {
        abortTabExecution(tabId);
        const prev = get().tabExecution[tabId];
        if (!prev) return;
        if (prev.status === "running") {
          const requestSeq = allocateExecutionRequestSeq(prev.requestSeq);
          set((s) => {
            const current = s.tabExecution[tabId];
            if (!current || current.status !== "running") return s;
            return {
              tabExecution: {
                ...s.tabExecution,
                [tabId]: {
                  ...current,
                  status: current.data ? "success" : "idle",
                  isFetchingNextPage: false,
                  nextPageError: null,
                  error: null,
                  requestSeq,
                },
              },
            };
          });
        } else if (prev.isFetchingNextPage) {
          set((s) => {
            const current = s.tabExecution[tabId];
            if (!current || !current.isFetchingNextPage) return s;
            return {
              tabExecution: {
                ...s.tabExecution,
                [tabId]: {
                  ...current,
                  isFetchingNextPage: false,
                },
              },
            };
          });
        }
      },

      executeTabQuery: async (
        tabId,
        query,
        connection,
        limit = 1000,
        parameters = {},
        displayQuery,
        timeRange,
      ) => {
        abortTabExecution(tabId);
        const prev = get().tabExecution[tabId] ?? EMPTY_TAB_EXECUTION;
        const requestSeq = allocateExecutionRequestSeq(prev.requestSeq);
        const scopeVersion = currentExecutionScopeVersion;
        const appState = useAppStore.getState();
        const queryScopeRevision = appState.queryScopeRevision;
        const scopeKey = getAppQueryScopeKey(appState);
        const targetTab = get().tabs.find((t) => t.id === tabId);
        const effectiveConnectionKey = normalizeConnectionScopeKey(
          connection !== undefined
            ? connection
            : (targetTab?.connection ?? appState.activeDatabaseConnection),
        );
        const resolvedConnection = effectiveConnectionKey || undefined;
        const executedQuery = query.trim();
        const submittedQuery = (displayQuery ?? query).trim();
        if (!executedQuery) {
          set((s) => ({
            tabExecution: {
              ...s.tabExecution,
              [tabId]: {
                ...EMPTY_TAB_EXECUTION,
                requestSeq,
              },
            },
          }));
          return;
        }

        const controller = new AbortController();
        activeTabControllers.set(tabId, controller);

        set((s) => ({
          tabExecution: {
            ...s.tabExecution,
            [tabId]: {
              ...prev,
              submittedQuery,
              executedQuery,
              parameters,
              limit,
              connection: resolvedConnection,
              timeRange,
              status: "running",
              isFetchingNextPage: false,
              nextPageError: null,
              error: null,
              requestSeq,
            },
          },
        }));

        const isStaleOrAborted = () => {
          if (
            controller.signal.aborted ||
            scopeVersion !== currentExecutionScopeVersion ||
            scopeKey !== getAppQueryScopeKey()
          ) {
            return true;
          }
          const latest = get().tabExecution[tabId];
          if (!latest || latest.requestSeq !== requestSeq) return true;
          if (!get().tabs.some((t) => t.id === tabId)) return true;
          return false;
        };

        const startedAt = performance.now();

        try {
          let attempt = 0;
          let result: QueryResult;
          while (true) {
            try {
              result = await queryLqlEvents(
                executedQuery,
                parameters,
                limit,
                resolvedConnection,
                {
                  cursor: undefined,
                  pageSize: limit,
                  signal: controller.signal,
                }
              );
              break;
            } catch (err) {
              if (isAbortError(err) || isStaleOrAborted()) {
                return;
              }
              if (shouldRetryQuery(attempt, err)) {
                const delayMs = getRetryDelayMs(attempt);
                attempt += 1;
                if (delayMs > 0) {
                  await waitWithAbort(delayMs, controller.signal);
                }
                if (isStaleOrAborted()) {
                  return;
                }
                continue;
              }
              throw err;
            }
          }

          if (isStaleOrAborted()) return;

          const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
          const durationMs =
            typeof result.duration_ms === "number" && result.duration_ms > 0
              ? result.duration_ms
              : elapsedMs;

          set((s) => ({
            tabExecution: {
              ...s.tabExecution,
              [tabId]: {
                submittedQuery,
                executedQuery,
                parameters,
                limit,
                connection: resolvedConnection,
                dataConnection: resolvedConnection,
                timeRange,
                status: "success",
                data: result,
                pages: [result],
                isFetchingNextPage: false,
                nextPageError: null,
                durationMs,
                error: null,
                lastExecutedAt: Date.now(),
                requestSeq,
              },
            },
          }));

          get().addHistoryEntry({
            query: submittedQuery,
            durationMs,
            rowCount: result.rows?.length || 0,
            ...(resolvedConnection ? { connection: resolvedConnection } : {}),
          });
          if (result.rows?.length) {
            get().cacheAttributesFromRows(result.rows, queryScopeRevision, effectiveConnectionKey);
          }
        } catch (err) {
          if (isAbortError(err) || isStaleOrAborted()) {
            return;
          }
          const latest = get().tabExecution[tabId];
          if (!latest || latest.requestSeq !== requestSeq) return;

          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          const diagnosticMessage =
            err instanceof LqlQueryError && err.diagnostics?.[0]?.message
              ? err.diagnostics[0].message
              : errorMessage(err);

          set((s) => ({
            tabExecution: {
              ...s.tabExecution,
              [tabId]: {
                submittedQuery,
                executedQuery,
                parameters,
                limit,
                connection: resolvedConnection,
                dataConnection: latest.dataConnection,
                timeRange,
                status: "error",
                data: latest.data,
                pages: latest.pages,
                isFetchingNextPage: false,
                nextPageError: null,
                durationMs,
                error: err,
                lastExecutedAt: Date.now(),
                requestSeq,
              },
            },
          }));

          get().addHistoryEntry({
            query: submittedQuery,
            durationMs,
            rowCount: 0,
            ...(resolvedConnection ? { connection: resolvedConnection } : {}),
            error: diagnosticMessage,
          });
        } finally {
          if (activeTabControllers.get(tabId) === controller) {
            activeTabControllers.delete(tabId);
          }
        }
      },

      fetchNextTabPage: async (tabId) => {
        const current = get().tabExecution[tabId];
        if (!current || current.status !== "success" || current.isFetchingNextPage) {
          return;
        }
        const existingPages =
          current.pages && current.pages.length > 0
            ? current.pages
            : current.data
              ? [current.data]
              : [];
        const latestPage = existingPages[existingPages.length - 1];
        const nextCursor =
          latestPage?.has_more === true && latestPage.next_cursor
            ? latestPage.next_cursor
            : undefined;
        const queryToExecute = (current.executedQuery ?? current.submittedQuery).trim();
        if (!nextCursor || !queryToExecute) {
          return;
        }

        const expectedRequestSeq = current.requestSeq;
        const scopeVersion = currentExecutionScopeVersion;
        const appState = useAppStore.getState();
        const queryScopeRevision = appState.queryScopeRevision;
        const scopeKey = getAppQueryScopeKey(appState);
        const pageSize = current.limit ?? 1000;
        const parameters = current.parameters ?? {};
        const connection = current.connection;

        abortTabExecution(tabId);
        const controller = new AbortController();
        activeTabControllers.set(tabId, controller);

        set((s) => {
          const latest = s.tabExecution[tabId];
          if (!latest || latest.requestSeq !== expectedRequestSeq) return s;
          return {
            tabExecution: {
              ...s.tabExecution,
              [tabId]: {
                ...latest,
                isFetchingNextPage: true,
                nextPageError: null,
              },
            },
          };
        });

        const isStaleOrAborted = () => {
          if (
            controller.signal.aborted ||
            scopeVersion !== currentExecutionScopeVersion ||
            scopeKey !== getAppQueryScopeKey()
          ) {
            return true;
          }
          const latest = get().tabExecution[tabId];
          if (!latest || latest.requestSeq !== expectedRequestSeq) return true;
          if (!get().tabs.some((t) => t.id === tabId)) return true;
          return false;
        };

        try {
          let attempt = 0;
          let result: QueryResult;
          while (true) {
            try {
              result = await queryLqlEvents(
                queryToExecute,
                parameters,
                pageSize,
                connection,
                {
                  cursor: nextCursor,
                  pageSize,
                  signal: controller.signal,
                }
              );
              break;
            } catch (err) {
              if (isAbortError(err) || isStaleOrAborted()) {
                return;
              }
              if (shouldRetryQuery(attempt, err)) {
                const delayMs = getRetryDelayMs(attempt);
                attempt += 1;
                if (delayMs > 0) {
                  await waitWithAbort(delayMs, controller.signal);
                }
                if (isStaleOrAborted()) {
                  return;
                }
                continue;
              }
              throw err;
            }
          }

          if (isStaleOrAborted()) return;

          set((s) => {
            const latest = s.tabExecution[tabId];
            if (!latest || latest.requestSeq !== expectedRequestSeq) return s;
            const prevPages =
              latest.pages && latest.pages.length > 0
                ? latest.pages
                : latest.data
                  ? [latest.data]
                  : [];
            return {
              tabExecution: {
                ...s.tabExecution,
                [tabId]: {
                  ...latest,
                  status: "success",
                  data: result,
                  dataConnection: connection,
                  pages: [...prevPages, result],
                  isFetchingNextPage: false,
                  nextPageError: null,
                  lastExecutedAt: Date.now(),
                },
              },
            };
          });

          if (result.rows?.length) {
            get().cacheAttributesFromRows(result.rows, queryScopeRevision, connection);
          }
        } catch (err) {
          if (isAbortError(err) || isStaleOrAborted()) {
            return;
          }
          set((s) => {
            const latest = s.tabExecution[tabId];
            if (!latest || latest.requestSeq !== expectedRequestSeq) return s;
            return {
              tabExecution: {
                ...s.tabExecution,
                [tabId]: {
                  ...latest,
                  isFetchingNextPage: false,
                  nextPageError: err,
                },
              },
            };
          });
        } finally {
          if (activeTabControllers.get(tabId) === controller) {
            activeTabControllers.delete(tabId);
          }
        }
      },

      togglePinFacet: (facetKey) => {
        set((s) => ({
          pinnedFacets: s.pinnedFacets.includes(facetKey)
            ? s.pinnedFacets.filter((k) => k !== facetKey)
            : [...s.pinnedFacets, facetKey],
        }));
      },

      setDiscoveredAttributes: (attributes, scopeRevision) => {
        const revision = scopeRevision ?? getCurrentQueryScopeRevision();
        set((s) => {
          if (
            s.discoveredAttributesRevision === revision &&
            s.discoveredAttributes.length === attributes.length &&
            s.discoveredAttributes.every((attr, index) => attr === attributes[index])
          ) {
            return s;
          }
          return {
            discoveredAttributes: attributes,
            discoveredAttributesRevision: revision,
          };
        });
      },

      addHistoryEntry: (entry) => {
        const item: QueryHistoryEntry = {
          id: "hist-" + Math.random().toString(36).substring(2, 9),
          executedAt: new Date().toISOString(),
          ...entry,
        };
        set((s) => ({
          // Keep last 50 queries in history
          history: [item, ...s.history.slice(0, 49)],
        }));
      },

      clearHistory: () => set({ history: [] }),

      cacheAttributesFromRows: (rows, scopeRevision, connection = "") => {
        if (!Array.isArray(rows) || rows.length === 0) return;
        const revision = scopeRevision ?? getCurrentQueryScopeRevision();
        const state = get();
        if (state.cachedAttributesRevision !== null && revision < state.cachedAttributesRevision) {
          return;
        }
        const connectionKey = normalizeConnectionScopeKey(connection);
        const baseByConnection =
          state.cachedAttributesRevision === revision
            ? state.cachedAttributesByConnection
            : {};
        const existing = baseByConnection[connectionKey] ?? [];
        const discovered = new Set(existing);

        for (const row of rows) {
          if (!row || typeof row !== "object") continue;
          const record = row as Record<string, unknown>;

          if (record.attrs && typeof record.attrs === "object" && !Array.isArray(record.attrs)) {
            for (const attrKey of Object.keys(record.attrs as Record<string, unknown>)) {
              const fullKey = `attrs.${attrKey}`;
              if (isLqlIdentifier(fullKey)) {
                discovered.add(fullKey);
              }
            }
          }

          for (const key of Object.keys(record)) {
            if (key.startsWith("attrs.") && isLqlIdentifier(key)) {
              discovered.add(key);
            }
          }

          if (discovered.size >= MAX_CACHED_ATTRIBUTES) break;
        }

        if (discovered.size > existing.length) {
          const nextByConnection: Record<string, string[]> = {
            ...baseByConnection,
            [connectionKey]: Array.from(discovered)
              .sort()
              .slice(0, MAX_CACHED_ATTRIBUTES),
          };
          set((s) => ({
            cachedAttributesRevision: revision,
            cachedAttributesByConnection: nextByConnection,
            cachedAttributes: selectActiveCachedAttributes(
              s.tabs,
              s.activeTabId,
              s.tabExecution,
              nextByConnection,
              revision,
            ),
          }));
        }
      },

      getCachedAttributes: (connection = "", scopeRevision) => {
        const state = get();
        const expectedRevision = scopeRevision ?? useAppStore.getState().queryScopeRevision;
        if (state.cachedAttributesRevision !== expectedRevision) {
          return [];
        }
        return state.cachedAttributesByConnection[normalizeConnectionScopeKey(connection)] ?? [];
      },

      addSavedQuery: (input) => {
        const now = new Date().toISOString();
        const id = "sq-" + Math.random().toString(36).substring(2, 9);
        const description = input.description?.trim();
        const item: SavedQuery = {
          id,
          name: input.name.trim(),
          query: input.query.trim(),
          ...(description ? { description } : {}),
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          savedQueries: [item, ...s.savedQueries],
        }));
        return id;
      },

      updateSavedQuery: (id, updates) => {
        const now = new Date().toISOString();
        set((s) => ({
          savedQueries: s.savedQueries.map((item) => {
            if (item.id !== id) return item;
            const nextName = updates.name !== undefined ? updates.name.trim() : item.name;
            const nextQuery = updates.query !== undefined ? updates.query.trim() : item.query;
            const nextDescription =
              updates.description !== undefined
                ? updates.description.trim() || undefined
                : item.description;
            const updated: SavedQuery = {
              ...item,
              name: nextName || item.name,
              query: nextQuery || item.query,
              updatedAt: now,
            };
            if (nextDescription) {
              updated.description = nextDescription;
            } else {
              delete updated.description;
            }
            return updated;
          }),
        }));
      },

      deleteSavedQuery: (id) => {
        set((s) => ({
          savedQueries: s.savedQueries.filter((item) => item.id !== id),
        }));
      },

      getActiveQuery: () => {
        const activeTab = get().tabs.find((t) => t.id === get().activeTabId);
        return activeTab?.query || "from events | limit 100";
      },

      getTabExecution: (tabId) => {
        return get().tabExecution[tabId] ?? EMPTY_TAB_EXECUTION;
      },
    }),
    {
      name: "loza-query-store",
      storage: createJSONStorage(() => queryStorePersistence.storage),
      partialize: (state) => ({
        tabs: state.tabs,
        activeTabId: state.activeTabId,
        history: state.history,
        pinnedFacets: state.pinnedFacets,
        savedQueries: state.savedQueries,
      }),
      merge: (persistedState, currentState) => {
        const persisted =
          persistedState && typeof persistedState === "object"
            ? (persistedState as Partial<QueryStoreState>)
            : {};
        const rawSavedQueries = Array.isArray(persisted.savedQueries)
          ? persisted.savedQueries
          : [];
        const savedQueries: SavedQuery[] = rawSavedQueries.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const record = entry as Partial<SavedQuery> & { title?: string };
          const name = (record.name ?? record.title ?? "").trim();
          const query = (record.query ?? "").trim();
          if (!record.id || !name || !query) return [];
          const description = record.description?.trim();
          return [
            {
              id: record.id,
              name,
              query,
              ...(description ? { description } : {}),
              createdAt: record.createdAt ?? new Date().toISOString(),
              updatedAt: record.updatedAt ?? record.createdAt ?? new Date().toISOString(),
            },
          ];
        });
        return {
          ...currentState,
          ...persisted,
          cachedAttributes: currentState.cachedAttributes,
          cachedAttributesByConnection: currentState.cachedAttributesByConnection,
          cachedAttributesRevision: currentState.cachedAttributesRevision,
          discoveredAttributes: currentState.discoveredAttributes,
          discoveredAttributesRevision: currentState.discoveredAttributesRevision,
          pinnedFacets: Array.isArray(persisted.pinnedFacets)
            ? persisted.pinnedFacets
            : DEFAULT_PINNED_FACETS,
          savedQueries,
        };
      },
    }
  )
);

let lastObservedAppQueryScopeKey = getAppQueryScopeKey();

onScopeInvalidation(() => {
  lastObservedAppQueryScopeKey = getAppQueryScopeKey();
  useQueryStore.getState().invalidateExecutionScope();
});

if (typeof useAppStore.subscribe === "function") {
  useAppStore.subscribe((state) => {
    const nextScopeKey = getAppQueryScopeKey(state);
    if (nextScopeKey === lastObservedAppQueryScopeKey) return;
    lastObservedAppQueryScopeKey = nextScopeKey;
    useQueryStore.getState().invalidateExecutionScope();
  });
}
