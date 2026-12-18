import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { isLqlIdentifier } from "@/lib/lql/query-contract";
import { useAppStore } from "@/stores/app.store";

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
}

export interface QueryHistoryEntry {
  id: string;
  query: string;
  executedAt: string;
  durationMs: number;
  rowCount: number;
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
  cachedAttributes: string[];
  cachedAttributesRevision: number | null;
  pinnedFacets: string[];
  savedQueries: SavedQuery[];
  discoveredAttributes: string[];
  discoveredAttributesRevision: number | null;

  // Tab actions
  addTab: (query?: string, title?: string) => string;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  updateActiveTabQuery: (query: string) => void;
  renameTab: (id: string, title: string) => void;
  pinTab: (id: string) => void;

  // Facet & attribute actions
  togglePinFacet: (facetKey: string) => void;
  setDiscoveredAttributes: (attributes: string[], scopeRevision?: number) => void;

  // History actions
  addHistoryEntry: (entry: Omit<QueryHistoryEntry, "id" | "executedAt">) => void;
  clearHistory: () => void;

  // Session attribute cache tagged with the scope that produced its rows
  cacheAttributesFromRows: (rows: Record<string, unknown>[], scopeRevision?: number) => void;

  // Saved query actions
  addSavedQuery: (input: SavedQueryInput) => string;
  updateSavedQuery: (id: string, updates: SavedQueryUpdate) => void;
  deleteSavedQuery: (id: string) => void;

  // Quick getter
  getActiveQuery: () => string;
}

const MAX_CACHED_ATTRIBUTES = 500;

const DEFAULT_TAB: QueryTab = {
  id: "tab-1",
  title: "Query 1",
  query: DEFAULT_TAB_QUERY,
  isPinned: false,
};

export const useQueryStore = create<QueryStoreState>()(
  persist(
    (set, get) => ({
      tabs: [DEFAULT_TAB],
      activeTabId: "tab-1",
      history: [],
      cachedAttributes: [],
      cachedAttributesRevision: null,
      pinnedFacets: DEFAULT_PINNED_FACETS,
      savedQueries: [],
      discoveredAttributes: [],
      discoveredAttributesRevision: null,

      addTab: (query = "from events | limit 100", title) => {
        const currentTabs = get().tabs;
        const activeTabId = get().activeTabId;
        const nextTabs = [...currentTabs];

        while (nextTabs.length >= MAX_QUERY_TABS) {
          const evictIndex = nextTabs.findIndex(
            (tab) => !tab.isPinned && tab.id !== activeTabId
          );
          if (evictIndex === -1) {
            return activeTabId;
          }
          nextTabs.splice(evictIndex, 1);
        }

        const nextId = "tab-" + Math.random().toString(36).substring(2, 9);
        const existingTitles = new Set(nextTabs.map((tab) => tab.title));
        let tabCount = nextTabs.length + 1;
        while (existingTitles.has(`Query ${tabCount}`)) tabCount++;
        const newTab: QueryTab = {
          id: nextId,
          title: title || `Query ${tabCount}`,
          query,
        };
        set({
          tabs: [...nextTabs, newTab],
          activeTabId: nextId,
        });
        return nextId;
      },

      closeTab: (id) => {
        const currentTabs = get().tabs;
        if (currentTabs.length <= 1) {
          // Reset single tab
          set({
            tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100" }],
            activeTabId: "tab-1",
          });
          return;
        }

        const nextTabs = currentTabs.filter((t) => t.id !== id);
        let nextActiveId = get().activeTabId;
        if (nextActiveId === id) {
          nextActiveId = nextTabs[nextTabs.length - 1].id;
        }

        set({
          tabs: nextTabs,
          activeTabId: nextActiveId,
        });
      },

      setActiveTabId: (activeTabId) => set({ activeTabId }),

      updateActiveTabQuery: (query) => {
        const { activeTabId, tabs } = get();
        const activeTab = tabs.find((t) => t.id === activeTabId);
        if (activeTab && activeTab.query === query) return;
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === activeTabId ? { ...t, query } : t)),
        }));
      },

      renameTab: (id, title) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)),
        }));
      },

      pinTab: (id) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === id ? { ...t, isPinned: !t.isPinned } : t)),
        }));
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

      cacheAttributesFromRows: (rows, scopeRevision) => {
        if (!Array.isArray(rows) || rows.length === 0) return;
        const revision = scopeRevision ?? getCurrentQueryScopeRevision();
        const state = get();
        const existing =
          state.cachedAttributesRevision === revision ? state.cachedAttributes : [];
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
            cachedAttributesRevision: revision,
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
