import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { isLqlIdentifier } from "@/lib/lql/query-contract";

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

export interface SavedQuery {
  id: string;
  title: string;
  query: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuerySnippet {
  id: string;
  title: string;
  description: string;
  category: "HTTP & API" | "Errors & Panics" | "Performance" | "Tracing" | "Collector";
  query: string;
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

interface QueryStoreState {
  tabs: QueryTab[];
  activeTabId: string;
  history: QueryHistoryEntry[];
  cachedAttributes: string[];
  pinnedFacets: string[];
  savedQueries: SavedQuery[];
  discoveredAttributes: string[];

  // Tab actions
  addTab: (query?: string, title?: string) => string;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  updateActiveTabQuery: (query: string) => void;
  renameTab: (id: string, title: string) => void;
  pinTab: (id: string) => void;

  // Facet & attribute actions
  togglePinFacet: (facetKey: string) => void;
  setDiscoveredAttributes: (attributes: string[]) => void;

  // History actions
  addHistoryEntry: (entry: Omit<QueryHistoryEntry, "id" | "executedAt">) => void;
  clearHistory: () => void;

  // Session attribute cache for Monaco autocomplete
  cacheAttributesFromRows: (rows: Record<string, unknown>[]) => void;

  // Saved query actions
  saveQuery: (entry: { title: string; query: string }) => SavedQuery | null;
  updateSavedQuery: (id: string, updates: { title?: string; query?: string }) => boolean;
  deleteSavedQuery: (id: string) => void;

  // Quick getter
  getActiveQuery: () => string;
}

const MAX_CACHED_ATTRIBUTES = 500;

export const DEFAULT_PINNED_FACETS = [
  "service",
  "level",
  "environment",
  "kind",
  "status_code",
];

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
      pinnedFacets: DEFAULT_PINNED_FACETS,
      savedQueries: [],
      discoveredAttributes: [],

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
        const activeId = get().activeTabId;
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === activeId ? { ...t, query } : t)),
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

      setDiscoveredAttributes: (attributes) => {
        set((s) => {
          if (
            s.discoveredAttributes.length === attributes.length &&
            s.discoveredAttributes.every((attr, index) => attr === attributes[index])
          ) {
            return s;
          }
          return { discoveredAttributes: attributes };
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

      cacheAttributesFromRows: (rows) => {
        if (!Array.isArray(rows) || rows.length === 0) return;
        const existing = get().cachedAttributes;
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
            cachedAttributes: Array.from(discovered)
              .sort()
              .slice(0, MAX_CACHED_ATTRIBUTES),
          });
        }
      },

      saveQuery: ({ title, query }) => {
        const trimmedTitle = title.trim();
        const trimmedQuery = query.trim();
        if (!trimmedTitle || !trimmedQuery) return null;

        const now = new Date().toISOString();
        const item: SavedQuery = {
          id: "sq-" + Math.random().toString(36).substring(2, 9),
          title: trimmedTitle,
          query: trimmedQuery,
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          savedQueries: [item, ...s.savedQueries],
        }));
        return item;
      },

      updateSavedQuery: (id, updates) => {
        const existing = get().savedQueries.find((item) => item.id === id);
        if (!existing) return false;

        const nextTitle = updates.title !== undefined ? updates.title.trim() : existing.title;
        const nextQuery = updates.query !== undefined ? updates.query.trim() : existing.query;
        if (!nextTitle || !nextQuery) return false;

        const now = new Date().toISOString();
        set((s) => ({
          savedQueries: s.savedQueries.map((item) =>
            item.id === id
              ? { ...item, title: nextTitle, query: nextQuery, updatedAt: now }
              : item
          ),
        }));
        return true;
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
        const persisted = (persistedState ?? {}) as Partial<QueryStoreState>;
        return {
          ...currentState,
          ...persisted,
          pinnedFacets: Array.isArray(persisted.pinnedFacets)
            ? persisted.pinnedFacets
            : DEFAULT_PINNED_FACETS,
          savedQueries: Array.isArray(persisted.savedQueries) ? persisted.savedQueries : [],
        };
      },
    }
  )
);
