import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { isAbortError, LqlQueryError } from "@/lib/api/errors";
import { queryLqlEvents, type LqlQueryValue } from "@/lib/api/events";
import { mergePaginatedQueryRows } from "@/lib/events/pagination";
import { onScopeInvalidation, shouldRetryQuery } from "@/lib/query-client";
import { toggleDiffSelection } from "@/lib/explore-state";
import {
  applyTimeRangeToLql,
  isLqlIdentifier,
  type VisualQueryState,
} from "@/lib/lql/query-contract";
import { errorMessage, isLatestRequest } from "@/lib/page-logic";
import { timeRangeEquals, type TimeRange } from "@/lib/time-range";
import { useAppStore, type AppState } from "@/stores/app.store";
import type { ExploreViewMode } from "@/stores/saved-queries.store";
import type { LozaEvent, QueryResult } from "@/types/event";

export type QueryViewMode = ExploreViewMode;

export const MAX_TAB_RESULT_ROWS = 1000;
export const MAX_QUERY_TABS = 20;
export const QUERY_STORE_PERSIST_DEBOUNCE_MS = 300;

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

// Non-persisted per-tab AbortControllers for cancelling in-flight LQL requests
const tabAbortControllers = new Map<string, AbortController>();
let nextExecutionRequestSeq = 0;
let currentExecutionScopeVersion = 0;

function allocateExecutionRequestSeq(currentSeq = 0): number {
  nextExecutionRequestSeq = Math.max(nextExecutionRequestSeq, currentSeq) + 1;
  return nextExecutionRequestSeq;
}

function abortTabRequest(tabId: string): void {
  const controller = tabAbortControllers.get(tabId);
  if (controller) {
    tabAbortControllers.delete(tabId);
    controller.abort();
  }
}

function abortAllTabRequests(): void {
  const controllers = Array.from(tabAbortControllers.values());
  tabAbortControllers.clear();
  for (const controller of controllers) {
    controller.abort();
  }
}

function getAppQueryScopeKey(state: AppState = useAppStore.getState()): string {
  return JSON.stringify([
    state.queryScopeRevision,
    state.collectorUrl,
    state.cortexUrl,
    state.apiKey,
    state.activeCollector,
    state.activeEnvironment,
    state.activeDatabaseConnection,
  ]);
}

function getQueryRetryDelayMs(failureCount: number): number {
  const mode = (import.meta as { env?: { MODE?: string } }).env?.MODE;
  if (mode === "test") return 0;
  return Math.min(1000 * 2 ** failureCount, 30_000);
}

function waitForRetryDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function flushQueryStorePersistence(): void {
  queryStorePersistence.flush();
}

export interface QueryTab {
  id: string;
  title: string;
  query: string;
  isPinned?: boolean;
  activeView?: QueryViewMode;
  connection?: string;
  isVisualMode?: boolean;
}

export interface TabRequestIdentity {
  scopeRevision: number;
  generation: number;
  seq: number;
}

export interface QueryTabRuntime {
  submittedQuery: string | null;
  submittedConnection: string;
  submittedTimeRange?: TimeRange;
  isLoading: boolean;
  isFetchingNextPage: boolean;
  columns: string[];
  rows: Record<string, unknown>[];
  pages: QueryResult[];
  nextCursor?: string;
  limitApplied: number;
  durationMs?: number;
  error: unknown | null;
  nextPageError: unknown | null;
  selectedEvent: LozaEvent | Record<string, unknown> | null;
  diffEvents: (LozaEvent | Record<string, unknown>)[];
  requestScopeRevision: number;
  requestGeneration: number;
  requestSeq: number;
}

export const EMPTY_TAB_RUNTIME: QueryTabRuntime = {
  submittedQuery: null,
  submittedConnection: "",
  submittedTimeRange: undefined,
  isLoading: false,
  isFetchingNextPage: false,
  columns: [],
  rows: [],
  pages: [],
  nextCursor: undefined,
  limitApplied: MAX_TAB_RESULT_ROWS,
  durationMs: undefined,
  error: null,
  nextPageError: null,
  selectedEvent: null,
  diffEvents: [],
  requestScopeRevision: 0,
  requestGeneration: 0,
  requestSeq: 0,
};

export type TabExecutionStatus = "idle" | "running" | "success" | "error";

export interface TabExecutionState {
  submittedQuery: string;
  executedQuery?: string;
  parameters?: Record<string, LqlQueryValue>;
  limit?: number;
  connection?: string;
  timeRange?: TimeRange;
  status: TabExecutionStatus;
  data: QueryResult | null;
  pages?: QueryResult[];
  isFetchingNextPage?: boolean;
  nextPageError?: unknown | null;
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

/** Stable partition placing pinned tabs ahead of unpinned tabs. */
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

export function getTabRuntime(
  tabRuntimes: Record<string, QueryTabRuntime>,
  tabId: string
): QueryTabRuntime {
  return tabRuntimes[tabId] ?? EMPTY_TAB_RUNTIME;
}

/** Guard against stale async responses across scope revisions, tab lifecycle generations, and sequences. */
export function isLatestTabRequest(
  request: TabRequestIdentity,
  current: TabRequestIdentity
): boolean {
  return (
    request.scopeRevision === current.scopeRevision &&
    request.generation === current.generation &&
    isLatestRequest(request.seq, current.seq)
  );
}

export function isTabResultStale(
  tab: QueryTab | undefined,
  runtime: QueryTabRuntime,
  fallbackConnection = ""
): boolean {
  if (!tab || runtime.submittedQuery === null || runtime.isLoading) {
    return false;
  }
  const currentQuery = tab.query.trim();
  const currentConnection = (tab.connection ?? fallbackConnection).trim();
  return (
    currentQuery !== runtime.submittedQuery ||
    currentConnection !== runtime.submittedConnection
  );
}

function formatHistoryError(err: unknown): string {
  if (err instanceof LqlQueryError) {
    const diagnostics = err.diagnostics ?? [];
    if (diagnostics.length > 0) {
      return diagnostics.map((d) => d.message).join("; ");
    }
    return err.message || "LQL compilation failed";
  }
  return errorMessage(err, "Execution error");
}

export const DEFAULT_PINNED_FACETS = [
  "service",
  "level",
  "environment",
  "kind",
  "status_code",
];

interface AddTabOptions {
  activeView?: QueryViewMode;
  isVisualMode?: boolean;
  connection?: string;
}

interface QueryStoreState {
  tabs: QueryTab[];
  activeTabId: string;
  history: QueryHistoryEntry[];
  tabRuntimes: Record<string, QueryTabRuntime>;
  tabGenerations: Record<string, number>;
  tabExecution: Record<string, TabExecutionState>;
  tabVisualState: Record<string, VisualQueryState>;
  cachedAttributes: string[];
  cachedAttributesRevision: number | null;
  pinnedFacets: string[];
  savedQueries: SavedQuery[];

  // Tab actions
  addTab: (
    query?: string,
    title?: string,
    connectionOrOptions?: string | AddTabOptions
  ) => string;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  updateActiveTabQuery: (query: string) => void;
  updateActiveTabView: (activeView: QueryViewMode) => void;
  updateActiveTabConnection: (connection: string) => void;
  setTabActiveView: (id: string, activeView: QueryViewMode) => void;
  setTabVisualMode: (id: string, isVisualMode: boolean) => void;
  setTabVisualState: (id: string, state: VisualQueryState | null) => void;
  renameTab: (id: string, title: string) => void;
  pinTab: (id: string) => void;

  // Per-tab runtime & execution actions
  executeTabQuery: {
    (
      tabId: string,
      query: string,
      connection?: string,
      timeRange?: TimeRange
    ): Promise<void>;
    (
      tabId: string,
      query: string,
      connection?: string,
      limit?: number,
      parameters?: Record<string, LqlQueryValue>,
      displayQuery?: string,
      timeRange?: TimeRange
    ): Promise<void>;
  };
  fetchNextTabPage: (tabId: string) => Promise<void>;
  cancelTabQuery: (tabId: string) => void;
  cancelTabExecution: (tabId: string) => void;
  setTabSelectedEvent: (tabId: string, event: LozaEvent | Record<string, unknown> | null) => void;
  toggleTabDiffEvent: (tabId: string, event: LozaEvent | Record<string, unknown>) => void;
  clearTabDiffEvents: (tabId: string) => void;
  invalidateQueryScope: () => void;
  invalidateExecutionScope: () => void;
  invalidateTimeRangeExecutions: (expectedRange?: TimeRange) => void;

  // Facet actions
  togglePinFacet: (facetKey: string) => void;

  // History actions
  addHistoryEntry: (entry: Omit<QueryHistoryEntry, "id" | "executedAt">) => void;
  clearHistory: () => void;

  // Session attribute cache tagged with the scope that produced its rows
  cacheAttributesFromRows: (rows: Record<string, unknown>[], scopeRevision: number) => void;

  // Saved query actions
  addSavedQuery: (input: SavedQueryInput) => string;
  updateSavedQuery: (id: string, updates: SavedQueryUpdate) => void;
  deleteSavedQuery: (id: string) => void;

  // Quick getters
  getActiveQuery: () => string;
  getTabExecution: (tabId: string) => TabExecutionState;
}

const MAX_CACHED_ATTRIBUTES = 500;

const DEFAULT_TAB: QueryTab = {
  id: "tab-1",
  title: "Query 1",
  query: "from events | limit 100",
  isPinned: false,
  activeView: "table",
  connection: "",
  isVisualMode: false,
};

export function selectPersistedQueryState(state: QueryStoreState) {
  return {
    tabs: state.tabs,
    activeTabId: state.activeTabId,
    history: state.history,
    pinnedFacets: state.pinnedFacets,
    savedQueries: state.savedQueries,
  };
}

export const useQueryStore = create<QueryStoreState>()(
  persist(
    (set, get) => {
      const cancelTabInternal = (tabId: string) => {
        abortTabRequest(tabId);
        const state = get();
        const prevRuntime = state.tabRuntimes[tabId];
        const prevExec = state.tabExecution[tabId];
        if (
          (!prevRuntime || (!prevRuntime.isLoading && !prevRuntime.isFetchingNextPage)) &&
          (!prevExec || (prevExec.status !== "running" && !prevExec.isFetchingNextPage))
        ) {
          return;
        }
        const isRunning =
          Boolean(prevRuntime?.isLoading) || prevExec?.status === "running";
        const nextSeq = isRunning
          ? allocateExecutionRequestSeq(
              Math.max(prevRuntime?.requestSeq ?? 0, prevExec?.requestSeq ?? 0)
            )
          : undefined;

        set((s) => {
          const curRuntime = s.tabRuntimes[tabId];
          const curExec = s.tabExecution[tabId];
          const nextRuntimes = { ...s.tabRuntimes };
          const nextExecution = { ...s.tabExecution };

          if (curRuntime && (curRuntime.isLoading || curRuntime.isFetchingNextPage)) {
            nextRuntimes[tabId] = {
              ...curRuntime,
              isLoading: false,
              isFetchingNextPage: false,
              ...(nextSeq !== undefined ? { requestSeq: nextSeq } : {}),
            };
          }
          if (curExec) {
            if (curExec.status === "running") {
              nextExecution[tabId] = {
                ...curExec,
                status: curExec.data ? "success" : "idle",
                isFetchingNextPage: false,
                nextPageError: null,
                error: null,
                requestSeq: nextSeq ?? allocateExecutionRequestSeq(curExec.requestSeq),
              };
            } else if (curExec.isFetchingNextPage) {
              nextExecution[tabId] = {
                ...curExec,
                isFetchingNextPage: false,
              };
            }
          }
          return {
            tabRuntimes: nextRuntimes,
            tabExecution: nextExecution,
          };
        });
      };

      const invalidateScopeInternal = () => {
        currentExecutionScopeVersion += 1;
        allocateExecutionRequestSeq();
        abortAllTabRequests();
        set((s) => {
          const nextGenerations = { ...s.tabGenerations };
          const tabIds = new Set<string>([
            ...s.tabs.map((t) => t.id),
            ...Object.keys(s.tabRuntimes),
            ...Object.keys(s.tabExecution),
            ...Object.keys(s.tabGenerations),
          ]);
          for (const id of tabIds) {
            nextGenerations[id] = (nextGenerations[id] ?? 0) + 1;
          }
          return {
            tabRuntimes: {},
            tabExecution: {},
            tabGenerations: nextGenerations,
            cachedAttributes: [],
            cachedAttributesRevision: null,
          };
        });
      };

      return {
        tabs: [DEFAULT_TAB],
        activeTabId: "tab-1",
        history: [],
        tabRuntimes: {},
        tabGenerations: {},
        tabExecution: {},
        tabVisualState: {},
        cachedAttributes: [],
        cachedAttributesRevision: null,
        pinnedFacets: DEFAULT_PINNED_FACETS,
        savedQueries: [],

        addTab: (query = "from events | limit 100", title, connectionOrOptions) => {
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
            if (evicted) {
              evictedIds.push(evicted.id);
            }
          }

          const options: AddTabOptions =
            typeof connectionOrOptions === "string"
              ? { connection: connectionOrOptions }
              : (connectionOrOptions ?? {});

          const nextId = "tab-" + Math.random().toString(36).substring(2, 9);
          const existingTitles = new Set(nextTabs.map((tab) => tab.title));
          let tabCount = nextTabs.length + 1;
          while (existingTitles.has(`Query ${tabCount}`)) tabCount++;
          const newTab: QueryTab = {
            id: nextId,
            title: title || `Query ${tabCount}`,
            query,
            isPinned: false,
            activeView: options.activeView ?? "table",
            connection: options.connection ?? "",
            isVisualMode: options.isVisualMode ?? false,
          };
          set((s) => {
            const nextRuntimes = { ...s.tabRuntimes };
            const nextGenerations = { ...s.tabGenerations };
            const nextExecution = { ...s.tabExecution };
            const nextVisual = { ...s.tabVisualState };
            for (const id of evictedIds) {
              abortTabRequest(id);
              delete nextRuntimes[id];
              delete nextExecution[id];
              delete nextVisual[id];
              nextGenerations[id] = (nextGenerations[id] ?? 0) + 1;
            }
            return {
              tabs: orderTabs([...nextTabs, newTab]),
              activeTabId: nextId,
              tabRuntimes: nextRuntimes,
              tabGenerations: nextGenerations,
              tabExecution: nextExecution,
              tabVisualState: nextVisual,
            };
          });
          return nextId;
        },

        closeTab: (id) => {
          const currentTabs = get().tabs;
          const target = currentTabs.find((t) => t.id === id);
          if (!target || target.isPinned) {
            return;
          }

          if (currentTabs.length <= 1) {
            abortAllTabRequests();
            allocateExecutionRequestSeq();
            // Reset single unpinned tab, advance generation so late results from
            // the closed tab cannot overwrite the recreated default tab, and clear runtime state.
            set((s) => {
              const nextGenerations = { ...s.tabGenerations };
              nextGenerations[id] = (nextGenerations[id] ?? 0) + 1;
              if (id !== DEFAULT_TAB.id) {
                nextGenerations[DEFAULT_TAB.id] = (nextGenerations[DEFAULT_TAB.id] ?? 0) + 1;
              }
              return {
                tabs: [{ ...DEFAULT_TAB }],
                activeTabId: DEFAULT_TAB.id,
                tabRuntimes: {},
                tabExecution: {},
                tabVisualState: {},
                tabGenerations: nextGenerations,
              };
            });
            return;
          }

          abortTabRequest(id);
          const nextTabs = currentTabs.filter((t) => t.id !== id);
          let nextActiveId = get().activeTabId;
          if (nextActiveId === id) {
            nextActiveId = nextTabs[nextTabs.length - 1].id;
          }

          set((s) => {
            const nextRuntimes = { ...s.tabRuntimes };
            delete nextRuntimes[id];
            const nextExecution = { ...s.tabExecution };
            delete nextExecution[id];
            const nextVisual = { ...s.tabVisualState };
            delete nextVisual[id];
            return {
              tabs: nextTabs,
              activeTabId: nextActiveId,
              tabRuntimes: nextRuntimes,
              tabExecution: nextExecution,
              tabVisualState: nextVisual,
              tabGenerations: {
                ...s.tabGenerations,
                [id]: (s.tabGenerations[id] ?? 0) + 1,
              },
            };
          });
        },

        setActiveTabId: (activeTabId) => set({ activeTabId }),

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

        setTabActiveView: (id, activeView) => {
          set((s) => ({
            tabs: s.tabs.map((t) => (t.id === id ? { ...t, activeView } : t)),
          }));
        },

        updateActiveTabView: (activeView) => {
          const activeId = get().activeTabId;
          set((s) => ({
            tabs: s.tabs.map((t) => (t.id === activeId ? { ...t, activeView } : t)),
          }));
        },

        updateActiveTabConnection: (connection) => {
          const activeId = get().activeTabId;
          set((s) => ({
            tabs: s.tabs.map((t) => (t.id === activeId ? { ...t, connection } : t)),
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

        executeTabQuery: async (
          tabId: string,
          query: string,
          connection = "",
          limitOrTimeRange?: number | TimeRange,
          parametersArg?: Record<string, LqlQueryValue>,
          displayQueryArg?: string,
          timeRangeArg?: TimeRange
        ) => {
          if (!get().tabs.some((t) => t.id === tabId)) return;

          let limit = MAX_TAB_RESULT_ROWS;
          let parameters: Record<string, LqlQueryValue> = {};
          let displayQuery: string | undefined;
          let timeRange: TimeRange | undefined;

          if (typeof limitOrTimeRange === "number") {
            limit = limitOrTimeRange;
            parameters = parametersArg ?? {};
            displayQuery = displayQueryArg;
            timeRange = timeRangeArg;
          } else if (limitOrTimeRange && typeof limitOrTimeRange === "object") {
            timeRange = limitOrTimeRange;
          }

          // Abort any in-flight request for this tab before starting a new execution
          abortTabRequest(tabId);

          const appState = useAppStore.getState();
          const requestScopeRevision = appState.queryScopeRevision;
          const scopeVersion = currentExecutionScopeVersion;
          const scopeKey = getAppQueryScopeKey(appState);
          const stateBeforeStart = get();
          const requestGeneration = stateBeforeStart.tabGenerations[tabId] ?? 0;
          const prevRuntime = getTabRuntime(stateBeforeStart.tabRuntimes, tabId);
          const prevExec = stateBeforeStart.tabExecution[tabId] ?? EMPTY_TAB_EXECUTION;
          const requestSeq = allocateExecutionRequestSeq(
            Math.max(prevRuntime.requestSeq, prevExec.requestSeq)
          );

          const rawTrimmed = query.trim();
          const submittedQuery = (displayQuery ?? query).trim();

          if (!rawTrimmed) {
            set((s) => ({
              tabRuntimes: {
                ...s.tabRuntimes,
                [tabId]: {
                  ...EMPTY_TAB_RUNTIME,
                  requestScopeRevision,
                  requestGeneration,
                  requestSeq,
                },
              },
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

          const scopedExecution =
            displayQuery === undefined && timeRange
              ? applyTimeRangeToLql(rawTrimmed, timeRange)
              : { query: rawTrimmed, parameters };
          const executedQuery = scopedExecution.query;
          const effectiveParameters = scopedExecution.parameters;
          const normalizedConnection = (connection ?? "").trim();

          const controller = new AbortController();
          tabAbortControllers.set(tabId, controller);

          const prevSubmittedQuery = prevRuntime.submittedQuery;
          const prevSubmittedConnection = prevRuntime.submittedConnection;
          const prevError = prevRuntime.error;

          const requestIdentity: TabRequestIdentity = {
            scopeRevision: requestScopeRevision,
            generation: requestGeneration,
            seq: requestSeq,
          };

          const isCurrentTabRequest = (state: QueryStoreState): boolean => {
            if (
              scopeVersion !== currentExecutionScopeVersion ||
              scopeKey !== getAppQueryScopeKey() ||
              useAppStore.getState().queryScopeRevision !== requestIdentity.scopeRevision
            ) {
              return false;
            }
            if (!state.tabs.some((t) => t.id === tabId)) return false;
            const currentGeneration = state.tabGenerations[tabId] ?? 0;
            if (currentGeneration !== requestIdentity.generation) return false;
            const currentRuntime = getTabRuntime(state.tabRuntimes, tabId);
            const currentExec = state.tabExecution[tabId];
            if (!currentExec || currentExec.requestSeq !== requestSeq) return false;
            return isLatestTabRequest(requestIdentity, {
              scopeRevision: currentRuntime.requestScopeRevision,
              generation: currentRuntime.requestGeneration,
              seq: currentRuntime.requestSeq,
            });
          };

          set((s) => ({
            tabRuntimes: {
              ...s.tabRuntimes,
              [tabId]: {
                ...getTabRuntime(s.tabRuntimes, tabId),
                submittedQuery,
                submittedConnection: normalizedConnection,
                submittedTimeRange: timeRange,
                isLoading: true,
                isFetchingNextPage: false,
                error: null,
                nextPageError: null,
                requestScopeRevision,
                requestGeneration,
                requestSeq,
              },
            },
            tabExecution: {
              ...s.tabExecution,
              [tabId]: {
                ...(s.tabExecution[tabId] ?? EMPTY_TAB_EXECUTION),
                submittedQuery,
                executedQuery,
                parameters: effectiveParameters,
                limit,
                connection: normalizedConnection || undefined,
                timeRange,
                status: "running",
                isFetchingNextPage: false,
                nextPageError: null,
                error: null,
                requestSeq,
              },
            },
          }));

          const startedAt = performance.now();

          try {
            let failureCount = 0;
            let result: QueryResult;

            while (true) {
              try {
                result = await queryLqlEvents(
                  executedQuery,
                  effectiveParameters,
                  limit,
                  normalizedConnection || undefined,
                  {
                    cursor: undefined,
                    pageSize: limit,
                    signal: controller.signal,
                  }
                );
                break;
              } catch (attemptErr) {
                if (
                  controller.signal.aborted ||
                  isAbortError(attemptErr) ||
                  !isCurrentTabRequest(get()) ||
                  !shouldRetryQuery(failureCount, attemptErr)
                ) {
                  throw attemptErr;
                }
                const delayMs = getQueryRetryDelayMs(failureCount);
                failureCount += 1;
                await waitForRetryDelay(delayMs, controller.signal);
                if (!isCurrentTabRequest(get())) return;
              }
            }

            const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
            const durationMs =
              typeof result.duration_ms === "number" && result.duration_ms > 0
                ? Math.round(result.duration_ms)
                : elapsedMs;

            if (controller.signal.aborted || !isCurrentTabRequest(get())) return;

            const cappedRows = (result.rows ?? []).slice(0, limit);
            const columns = result.columns ?? [];
            const page: QueryResult = {
              ...result,
              columns,
              rows: cappedRows,
            };
            const nextCursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
            const limitApplied =
              typeof page.limit_applied === "number" && page.limit_applied > 0
                ? page.limit_applied
                : limit;

            set((s) => ({
              tabRuntimes: {
                ...s.tabRuntimes,
                [tabId]: {
                  ...getTabRuntime(s.tabRuntimes, tabId),
                  submittedQuery,
                  submittedConnection: normalizedConnection,
                  submittedTimeRange: timeRange,
                  isLoading: false,
                  isFetchingNextPage: false,
                  columns,
                  rows: cappedRows,
                  pages: [page],
                  nextCursor,
                  limitApplied,
                  durationMs,
                  error: null,
                  nextPageError: null,
                  selectedEvent: null,
                  diffEvents: [],
                  requestScopeRevision,
                  requestGeneration,
                  requestSeq,
                },
              },
              tabExecution: {
                ...s.tabExecution,
                [tabId]: {
                  submittedQuery,
                  executedQuery,
                  parameters: effectiveParameters,
                  limit,
                  connection: normalizedConnection || undefined,
                  timeRange,
                  status: "success",
                  data: page,
                  pages: [page],
                  isFetchingNextPage: false,
                  nextPageError: null,
                  error: null,
                  lastExecutedAt: Date.now(),
                  requestSeq,
                },
              },
            }));

            get().addHistoryEntry({
              query: submittedQuery,
              connection: normalizedConnection || undefined,
              durationMs,
              rowCount: cappedRows.length,
            });
            if (cappedRows.length > 0) {
              get().cacheAttributesFromRows(cappedRows, requestScopeRevision);
            }
          } catch (err) {
            const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));

            if (!isCurrentTabRequest(get())) return;

            if (controller.signal.aborted || isAbortError(err)) {
              set((s) => {
                const currentExec = s.tabExecution[tabId];
                return {
                  tabRuntimes: {
                    ...s.tabRuntimes,
                    [tabId]: {
                      ...getTabRuntime(s.tabRuntimes, tabId),
                      submittedQuery: prevSubmittedQuery,
                      submittedConnection: prevSubmittedConnection,
                      isLoading: false,
                      isFetchingNextPage: false,
                      error: prevError,
                    },
                  },
                  tabExecution: currentExec
                    ? {
                        ...s.tabExecution,
                        [tabId]: {
                          ...currentExec,
                          status: currentExec.data ? "success" : "idle",
                          isFetchingNextPage: false,
                        },
                      }
                    : s.tabExecution,
                };
              });
              return;
            }

            set((s) => {
              const latestExec = s.tabExecution[tabId];
              return {
                tabRuntimes: {
                  ...s.tabRuntimes,
                  [tabId]: {
                    ...getTabRuntime(s.tabRuntimes, tabId),
                    submittedQuery,
                    submittedConnection: normalizedConnection,
                    submittedTimeRange: timeRange,
                    isLoading: false,
                    isFetchingNextPage: false,
                    columns: [],
                    rows: [],
                    pages: [],
                    nextCursor: undefined,
                    limitApplied: limit,
                    durationMs: elapsedMs,
                    error: err,
                    nextPageError: null,
                    selectedEvent: null,
                    diffEvents: [],
                    requestScopeRevision,
                    requestGeneration,
                    requestSeq,
                  },
                },
                tabExecution: {
                  ...s.tabExecution,
                  [tabId]: {
                    submittedQuery,
                    executedQuery,
                    parameters: effectiveParameters,
                    limit,
                    connection: normalizedConnection || undefined,
                    timeRange,
                    status: "error",
                    data: latestExec?.data ?? null,
                    pages: latestExec?.pages ?? [],
                    isFetchingNextPage: false,
                    nextPageError: null,
                    error: err,
                    lastExecutedAt: Date.now(),
                    requestSeq,
                  },
                },
              };
            });

            get().addHistoryEntry({
              query: submittedQuery,
              connection: normalizedConnection || undefined,
              durationMs: elapsedMs,
              rowCount: 0,
              error: formatHistoryError(err),
            });
          } finally {
            if (tabAbortControllers.get(tabId) === controller) {
              tabAbortControllers.delete(tabId);
            }
          }
        },

        fetchNextTabPage: async (tabId) => {
          const stateBeforeStart = get();
          if (!stateBeforeStart.tabs.some((t) => t.id === tabId)) return;
          const prevRuntime = getTabRuntime(stateBeforeStart.tabRuntimes, tabId);
          const prevExec = stateBeforeStart.tabExecution[tabId];
          const submittedQuery = prevRuntime.submittedQuery ?? (prevExec?.submittedQuery || null);
          const existingPages =
            prevRuntime.pages.length > 0
              ? prevRuntime.pages
              : prevExec?.pages && prevExec.pages.length > 0
                ? prevExec.pages
                : prevExec?.data
                  ? [prevExec.data]
                  : [];
          const latestPage = existingPages[existingPages.length - 1];
          const cursor =
            prevRuntime.nextCursor ??
            (latestPage?.has_more === true && latestPage.next_cursor
              ? latestPage.next_cursor
              : undefined);
          if (
            !submittedQuery ||
            !cursor ||
            prevRuntime.isLoading ||
            prevRuntime.isFetchingNextPage ||
            prevExec?.status === "running" ||
            prevExec?.isFetchingNextPage
          ) {
            return;
          }

          abortTabRequest(tabId);
          const controller = new AbortController();
          tabAbortControllers.set(tabId, controller);

          const appState = useAppStore.getState();
          const requestScopeRevision = appState.queryScopeRevision;
          const scopeVersion = currentExecutionScopeVersion;
          const scopeKey = getAppQueryScopeKey(appState);
          const requestGeneration = stateBeforeStart.tabGenerations[tabId] ?? 0;
          const expectedRequestSeq = prevExec?.requestSeq ?? prevRuntime.requestSeq;
          const requestIdentity: TabRequestIdentity = {
            scopeRevision: requestScopeRevision,
            generation: requestGeneration,
            seq: expectedRequestSeq,
          };

          const isCurrentTabRequest = (state: QueryStoreState): boolean => {
            if (
              scopeVersion !== currentExecutionScopeVersion ||
              scopeKey !== getAppQueryScopeKey() ||
              useAppStore.getState().queryScopeRevision !== requestIdentity.scopeRevision
            ) {
              return false;
            }
            if (!state.tabs.some((t) => t.id === tabId)) return false;
            const currentGeneration = state.tabGenerations[tabId] ?? 0;
            if (currentGeneration !== requestIdentity.generation) return false;
            const currentExec = state.tabExecution[tabId];
            if (currentExec && currentExec.requestSeq !== expectedRequestSeq) return false;
            const currentRuntime = getTabRuntime(state.tabRuntimes, tabId);
            return currentRuntime.requestSeq === expectedRequestSeq;
          };

          const executedQuery =
            prevExec?.executedQuery?.trim() ||
            (prevRuntime.submittedTimeRange
              ? applyTimeRangeToLql(submittedQuery, prevRuntime.submittedTimeRange).query
              : submittedQuery);
          const effectiveParameters =
            prevExec?.parameters ??
            (prevRuntime.submittedTimeRange
              ? applyTimeRangeToLql(submittedQuery, prevRuntime.submittedTimeRange).parameters
              : {});
          const pageSize = prevExec?.limit ?? prevRuntime.limitApplied ?? MAX_TAB_RESULT_ROWS;
          const connection = prevExec?.connection ?? (prevRuntime.submittedConnection || undefined);

          set((s) => {
            const latestExec = s.tabExecution[tabId];
            return {
              tabRuntimes: {
                ...s.tabRuntimes,
                [tabId]: {
                  ...getTabRuntime(s.tabRuntimes, tabId),
                  isFetchingNextPage: true,
                  nextPageError: null,
                },
              },
              tabExecution: latestExec
                ? {
                    ...s.tabExecution,
                    [tabId]: {
                      ...latestExec,
                      isFetchingNextPage: true,
                      nextPageError: null,
                    },
                  }
                : s.tabExecution,
            };
          });

          const startedAt = performance.now();

          try {
            let failureCount = 0;
            let result: QueryResult;

            while (true) {
              try {
                result = await queryLqlEvents(
                  executedQuery,
                  effectiveParameters,
                  pageSize,
                  connection,
                  {
                    cursor,
                    pageSize,
                    signal: controller.signal,
                  }
                );
                break;
              } catch (attemptErr) {
                if (
                  controller.signal.aborted ||
                  isAbortError(attemptErr) ||
                  !isCurrentTabRequest(get()) ||
                  !shouldRetryQuery(failureCount, attemptErr)
                ) {
                  throw attemptErr;
                }
                const delayMs = getQueryRetryDelayMs(failureCount);
                failureCount += 1;
                await waitForRetryDelay(delayMs, controller.signal);
                if (!isCurrentTabRequest(get())) return;
              }
            }

            const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
            const durationMs =
              typeof result.duration_ms === "number" && result.duration_ms > 0
                ? Math.round(result.duration_ms)
                : elapsedMs;

            if (controller.signal.aborted || !isCurrentTabRequest(get())) return;

            const cappedRows = (result.rows ?? []).slice(0, pageSize);
            const pageColumns = result.columns ?? [];
            const nextPage: QueryResult = {
              ...result,
              columns: pageColumns,
              rows: cappedRows,
            };

            const latestRuntime = getTabRuntime(get().tabRuntimes, tabId);
            const nextPages = [...latestRuntime.pages, nextPage];
            const merged = mergePaginatedQueryRows(nextPages);
            const colSet = new Set<string>(latestRuntime.columns);
            for (const col of pageColumns) {
              colSet.add(col);
            }
            const nextCursor =
              nextPage.has_more && nextPage.next_cursor ? nextPage.next_cursor : undefined;
            const limitApplied =
              typeof nextPage.limit_applied === "number" && nextPage.limit_applied > 0
                ? nextPage.limit_applied
                : latestRuntime.limitApplied;

            set((s) => {
              const latestExec = s.tabExecution[tabId];
              const prevExecPages =
                latestExec?.pages && latestExec.pages.length > 0
                  ? latestExec.pages
                  : latestExec?.data
                    ? [latestExec.data]
                    : [];
              return {
                tabRuntimes: {
                  ...s.tabRuntimes,
                  [tabId]: {
                    ...getTabRuntime(s.tabRuntimes, tabId),
                    isFetchingNextPage: false,
                    columns: Array.from(colSet),
                    rows: merged.rows,
                    pages: nextPages,
                    nextCursor,
                    limitApplied,
                    durationMs,
                    nextPageError: null,
                  },
                },
                tabExecution: latestExec
                  ? {
                      ...s.tabExecution,
                      [tabId]: {
                        ...latestExec,
                        status: "success",
                        data: nextPage,
                        pages: [...prevExecPages, nextPage],
                        isFetchingNextPage: false,
                        nextPageError: null,
                        lastExecutedAt: Date.now(),
                      },
                    }
                  : s.tabExecution,
              };
            });

            if (cappedRows.length > 0) {
              get().cacheAttributesFromRows(cappedRows, requestScopeRevision);
            }
          } catch (err) {
            if (!isCurrentTabRequest(get())) return;

            if (controller.signal.aborted || isAbortError(err)) {
              set((s) => {
                const latestExec = s.tabExecution[tabId];
                return {
                  tabRuntimes: {
                    ...s.tabRuntimes,
                    [tabId]: {
                      ...getTabRuntime(s.tabRuntimes, tabId),
                      isFetchingNextPage: false,
                    },
                  },
                  tabExecution: latestExec
                    ? {
                        ...s.tabExecution,
                        [tabId]: {
                          ...latestExec,
                          isFetchingNextPage: false,
                        },
                      }
                    : s.tabExecution,
                };
              });
              return;
            }

            set((s) => {
              const latestExec = s.tabExecution[tabId];
              return {
                tabRuntimes: {
                  ...s.tabRuntimes,
                  [tabId]: {
                    ...getTabRuntime(s.tabRuntimes, tabId),
                    isFetchingNextPage: false,
                    nextPageError: err,
                  },
                },
                tabExecution: latestExec
                  ? {
                      ...s.tabExecution,
                      [tabId]: {
                        ...latestExec,
                        isFetchingNextPage: false,
                        nextPageError: err,
                      },
                    }
                  : s.tabExecution,
              };
            });
          } finally {
            if (tabAbortControllers.get(tabId) === controller) {
              tabAbortControllers.delete(tabId);
            }
          }
        },

        cancelTabQuery: cancelTabInternal,
        cancelTabExecution: cancelTabInternal,

        setTabSelectedEvent: (tabId, event) => {
          set((s) => ({
            tabRuntimes: {
              ...s.tabRuntimes,
              [tabId]: {
                ...getTabRuntime(s.tabRuntimes, tabId),
                selectedEvent: event,
              },
            },
          }));
        },

        toggleTabDiffEvent: (tabId, event) => {
          set((s) => {
            const runtime = getTabRuntime(s.tabRuntimes, tabId);
            const { nextEvents } = toggleDiffSelection(runtime.diffEvents, event);
            return {
              tabRuntimes: {
                ...s.tabRuntimes,
                [tabId]: {
                  ...runtime,
                  diffEvents: nextEvents,
                },
              },
            };
          });
        },

        clearTabDiffEvents: (tabId) => {
          set((s) => ({
            tabRuntimes: {
              ...s.tabRuntimes,
              [tabId]: {
                ...getTabRuntime(s.tabRuntimes, tabId),
                diffEvents: [],
              },
            },
          }));
        },

        invalidateQueryScope: invalidateScopeInternal,
        invalidateExecutionScope: invalidateScopeInternal,

        invalidateTimeRangeExecutions: (expectedRange) => {
          const state = get();
          if (!expectedRange) {
            allocateExecutionRequestSeq();
            abortAllTabRequests();
            if (
              Object.keys(state.tabExecution).length === 0 &&
              Object.keys(state.tabRuntimes).length === 0
            ) {
              return;
            }
            set({ tabExecution: {}, tabRuntimes: {} });
            return;
          }

          const staleTabIds = new Set<string>();
          for (const [tabId, exec] of Object.entries(state.tabExecution)) {
            if (exec.timeRange && !timeRangeEquals(exec.timeRange, expectedRange)) {
              staleTabIds.add(tabId);
            }
          }
          for (const [tabId, runtime] of Object.entries(state.tabRuntimes)) {
            if (
              runtime.submittedTimeRange &&
              !timeRangeEquals(runtime.submittedTimeRange, expectedRange)
            ) {
              staleTabIds.add(tabId);
            }
          }
          if (staleTabIds.size === 0) return;

          allocateExecutionRequestSeq();
          for (const tabId of staleTabIds) {
            abortTabRequest(tabId);
          }
          set((s) => {
            const nextExecution = { ...s.tabExecution };
            const nextRuntimes = { ...s.tabRuntimes };
            for (const tabId of staleTabIds) {
              delete nextExecution[tabId];
              delete nextRuntimes[tabId];
            }
            return { tabExecution: nextExecution, tabRuntimes: nextRuntimes };
          });
        },

        togglePinFacet: (facetKey) => {
          set((s) => ({
            pinnedFacets: s.pinnedFacets.includes(facetKey)
              ? s.pinnedFacets.filter((k) => k !== facetKey)
              : [...s.pinnedFacets, facetKey],
          }));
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

        cacheAttributesFromRows: (rows, scopeRevision) => {
          if (!Array.isArray(rows) || rows.length === 0) return;
          const state = get();
          const existing =
            state.cachedAttributesRevision === scopeRevision ? state.cachedAttributes : [];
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
            set({
              cachedAttributesRevision: scopeRevision,
              cachedAttributes: Array.from(discovered)
                .sort()
                .slice(0, MAX_CACHED_ATTRIBUTES),
            });
          }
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
      };
    },
    {
      name: "loza-query-store",
      storage: createJSONStorage(() => queryStorePersistence.storage),
      partialize: selectPersistedQueryState,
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
          tabRuntimes: currentState.tabRuntimes,
          tabGenerations: currentState.tabGenerations,
          tabExecution: currentState.tabExecution,
          tabVisualState: currentState.tabVisualState,
          cachedAttributes: currentState.cachedAttributes,
          cachedAttributesRevision: currentState.cachedAttributesRevision,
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
  useQueryStore.getState().invalidateQueryScope();
});

useAppStore.subscribe((state) => {
  const nextScopeKey = getAppQueryScopeKey(state);
  if (nextScopeKey === lastObservedAppQueryScopeKey) return;
  lastObservedAppQueryScopeKey = nextScopeKey;
  useQueryStore.getState().invalidateQueryScope();
});
