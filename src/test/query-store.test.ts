// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PINNED_FACETS,
  MAX_QUERY_TABS,
  QUERY_STORE_PERSIST_DEBOUNCE_MS,
  flushQueryStorePersistence,
  useQueryStore,
} from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events", isPinned: false }],
  activeTabId: "tab-1",
  history: [],
  cachedAttributes: [],
  cachedAttributesRevision: null,
  pinnedFacets: [...DEFAULT_PINNED_FACETS],
  savedQueries: [],
  discoveredAttributes: [],
  discoveredAttributesRevision: null,
};

function createMockStorage(onSetItem?: (key: string, value: string) => void): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      onSetItem?.(key, value);
      data.set(key, String(value));
    },
  };
}

const initialDashboardState = useDashboardStore.getState();

describe("Query store tab titles, bounds, and debounced persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    useQueryStore.setState(initialState);
    flushQueryStorePersistence();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useQueryStore.setState(initialState);
    flushQueryStorePersistence();
    localStorage.clear();
  });

  it("chooses a unique default title after an earlier tab is closed", () => {
    const secondTabId = useQueryStore.getState().addTab();
    useQueryStore.getState().addTab();
    useQueryStore.getState().closeTab(secondTabId);
    useQueryStore.getState().addTab();

    const titles = useQueryStore.getState().tabs.map((tab) => tab.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(titles).toEqual(["Query 1", "Query 3", "Query 4"]);
  });

  it("caches valid attrs.* keys across query results and rejects unsafe identifiers", () => {
    useQueryStore.getState().cacheAttributesFromRows([
      {
        service: "checkout",
        attrs: {
          region: "us-east",
          "tenant.tier": "enterprise",
          "bad|pipe": "x",
          "space key": "y",
        },
      },
      {
        "attrs.datacenter": "iad-1",
        "attrs.bad;semi": "nope",
      },
    ], 11);

    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.datacenter",
      "attrs.region",
      "attrs.tenant.tier",
    ]);

    // Subsequent runs merge into the session cache without duplicates
    useQueryStore.getState().cacheAttributesFromRows([
      { attrs: { region: "eu-west", cluster: "prod-2" } },
    ], 11);

    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.cluster",
      "attrs.datacenter",
      "attrs.region",
      "attrs.tenant.tier",
    ]);
  });

  it("isolates cachedAttributes and discoveredAttributes across queryScopeRevision transitions", () => {
    useQueryStore.getState().cacheAttributesFromRows(
      [{ attrs: { scope_a_key: "v1" } }],
      1,
    );
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.scope_a_key"]);
    expect(useQueryStore.getState().cachedAttributesRevision).toBe(1);

    // Switching scope replaces the cache instead of merging previous scope attributes
    useQueryStore.getState().cacheAttributesFromRows(
      [{ attrs: { scope_b_key: "v2" } }],
      2,
    );
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.scope_b_key"]);
    expect(useQueryStore.getState().cachedAttributesRevision).toBe(2);

    // setDiscoveredAttributes tags the scope revision and clears when empty
    useQueryStore.getState().setDiscoveredAttributes(["attrs.scope_a_key"], 1);
    expect(useQueryStore.getState().discoveredAttributes).toEqual(["attrs.scope_a_key"]);
    expect(useQueryStore.getState().discoveredAttributesRevision).toBe(1);

    useQueryStore.getState().setDiscoveredAttributes([], 2);
    expect(useQueryStore.getState().discoveredAttributes).toEqual([]);
    expect(useQueryStore.getState().discoveredAttributesRevision).toBe(2);
  });

  it("only carries discovered row attributes within one scope revision", () => {
    const { cacheAttributesFromRows } = useQueryStore.getState();
    cacheAttributesFromRows([{ attrs: { synthetic_scope_a: 1 } }], 11);
    cacheAttributesFromRows([{ attrs: { synthetic_scope_b: 2 } }], 12);

    expect(useQueryStore.getState().cachedAttributesRevision).toBe(12);
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.synthetic_scope_b"]);
  });

  it("caps tabs at MAX_QUERY_TABS and evicts the oldest unpinned inactive tab", () => {
    const firstTabId = useQueryStore.getState().tabs[0].id;
    useQueryStore.getState().pinTab(firstTabId);

    const addedIds: string[] = [];
    for (let i = 1; i < MAX_QUERY_TABS; i++) {
      addedIds.push(useQueryStore.getState().addTab(`from events | limit ${i}`, `Tab ${i}`));
    }
    expect(useQueryStore.getState().tabs).toHaveLength(MAX_QUERY_TABS);

    // Make the oldest unpinned tab active so it is NOT evicted; the next unpinned inactive tab should be evicted instead
    const oldestUnpinnedId = addedIds[0];
    const secondUnpinnedId = addedIds[1];
    useQueryStore.getState().setActiveTabId(oldestUnpinnedId);

    const overflowId = useQueryStore.getState().addTab("from events | limit 999", "Overflow");

    const tabs = useQueryStore.getState().tabs;
    expect(tabs).toHaveLength(MAX_QUERY_TABS);
    expect(tabs.some((t) => t.id === firstTabId)).toBe(true); // pinned preserved
    expect(tabs.some((t) => t.id === oldestUnpinnedId)).toBe(true); // active preserved
    expect(tabs.some((t) => t.id === secondUnpinnedId)).toBe(false); // oldest unpinned inactive evicted
    expect(tabs.some((t) => t.id === overflowId)).toBe(true);
    expect(useQueryStore.getState().activeTabId).toBe(overflowId);
  });

  it("keeps the active tab and all pinned tabs when every other tab is pinned at MAX_QUERY_TABS", () => {
    const tabs = Array.from({ length: MAX_QUERY_TABS }, (_, idx) => ({
      id: `tab-${idx + 1}`,
      title: `Query ${idx + 1}`,
      query: `from events | limit ${idx + 1}`,
      isPinned: idx < MAX_QUERY_TABS - 1,
    }));
    const activeId = tabs[MAX_QUERY_TABS - 1].id;
    useQueryStore.setState({ tabs, activeTabId: activeId });

    const returnedId = useQueryStore.getState().addTab("from events | limit 999", "Blocked");

    expect(returnedId).toBe(activeId);
    expect(useQueryStore.getState().tabs).toHaveLength(MAX_QUERY_TABS);
    expect(useQueryStore.getState().tabs.some((t) => t.id === activeId)).toBe(true);
    expect(useQueryStore.getState().tabs.filter((t) => t.isPinned)).toHaveLength(
      MAX_QUERY_TABS - 1
    );
  });

  it("debounces localStorage writes by 300ms and flushes pending writes on pagehide", () => {
    vi.useFakeTimers();
    const setItemSpy = vi.fn();
    const mockStorage = createMockStorage(setItemSpy);
    const pagehideListeners: Array<() => void> = [];
    vi.stubGlobal("localStorage", mockStorage);
    vi.stubGlobal("window", {
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "pagehide") pagehideListeners.push(cb);
      }),
      removeEventListener: vi.fn(),
    });

    // Rapid typing should coalesce into a single debounced write
    useQueryStore.getState().updateActiveTabQuery("from events | where a = 1");
    useQueryStore.getState().updateActiveTabQuery("from events | where a = 12");
    useQueryStore.getState().updateActiveTabQuery("from events | where a = 123");

    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(QUERY_STORE_PERSIST_DEBOUNCE_MS - 1);
    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(mockStorage.getItem("loza-query-store")).toContain("where a = 123");

    // Subsequent edit flushed immediately on pagehide
    setItemSpy.mockClear();
    useQueryStore.getState().updateActiveTabQuery("from events | where b = 456");
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(pagehideListeners.length).toBeGreaterThan(0);

    pagehideListeners.forEach((cb) => cb());
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(mockStorage.getItem("loza-query-store")).toContain("where b = 456");
  });

  it("swallows QuotaExceededError during debounced persistence so typing never throws", () => {
    vi.useFakeTimers();
    const quotaStorage = createMockStorage(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    vi.stubGlobal("localStorage", quotaStorage);

    expect(() => {
      useQueryStore.getState().updateActiveTabQuery("from events | limit 500");
      vi.advanceTimersByTime(QUERY_STORE_PERSIST_DEBOUNCE_MS);
    }).not.toThrow();
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 500");
  });
});

describe("Query store pinned facets", () => {
  beforeEach(() => {
    localStorage.clear();
    useQueryStore.setState({ ...initialState, pinnedFacets: [...DEFAULT_PINNED_FACETS] });
    flushQueryStorePersistence();
  });

  afterEach(() => {
    useQueryStore.setState({ ...initialState, pinnedFacets: [...DEFAULT_PINNED_FACETS] });
    flushQueryStorePersistence();
    localStorage.clear();
  });

  it("toggles facet keys in pinnedFacets and persists them to localStorage", () => {
    expect(useQueryStore.getState().pinnedFacets).toEqual(DEFAULT_PINNED_FACETS);

    useQueryStore.getState().togglePinFacet("route");
    expect(useQueryStore.getState().pinnedFacets).toContain("route");

    useQueryStore.getState().togglePinFacet("service");
    expect(useQueryStore.getState().pinnedFacets).not.toContain("service");

    flushQueryStorePersistence();
    const raw = localStorage.getItem("loza-query-store");
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as { state: { pinnedFacets: string[] } };
    expect(parsed.state.pinnedFacets).toContain("route");
    expect(parsed.state.pinnedFacets).not.toContain("service");
  });
});

describe("Query store savedQueries", () => {
  beforeEach(() => {
    useQueryStore.setState(initialState);
    flushQueryStorePersistence();
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
    flushQueryStorePersistence();
    useDashboardStore.setState(initialDashboardState, true);
    vi.useRealTimers();
  });

  it("adds a saved query with timestamps and trims whitespace", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T10:00:00.000Z"));

    const id = useQueryStore.getState().addSavedQuery({
      name: "  High-Severity Errors  ",
      query: '  from events | where level = "error"  ',
      description: "  Error events by service  ",
    });

    const saved = useQueryStore.getState().savedQueries;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({
      id,
      name: "High-Severity Errors",
      query: 'from events | where level = "error"',
      description: "Error events by service",
      createdAt: "2026-05-01T10:00:00.000Z",
      updatedAt: "2026-05-01T10:00:00.000Z",
    });
  });

  it("omits empty descriptions when adding or updating a saved query", () => {
    const id = useQueryStore.getState().addSavedQuery({
      name: "Latency",
      query: "from events | summarize p95(duration_ms)",
      description: "   ",
    });

    expect(useQueryStore.getState().savedQueries[0].description).toBeUndefined();

    useQueryStore.getState().updateSavedQuery(id, { description: "P95 latency" });
    expect(useQueryStore.getState().savedQueries[0].description).toBe("P95 latency");

    useQueryStore.getState().updateSavedQuery(id, { description: "  " });
    expect(useQueryStore.getState().savedQueries[0].description).toBeUndefined();
  });

  it("updates an existing saved query while preserving id and createdAt", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T10:00:00.000Z"));

    const id = useQueryStore.getState().addSavedQuery({
      name: "Initial Name",
      query: "from events | limit 10",
    });

    vi.setSystemTime(new Date("2026-05-01T12:30:00.000Z"));
    useQueryStore.getState().updateSavedQuery(id, {
      name: "Updated Name",
      query: "from events | limit 50",
      description: "Top 50 events",
    });

    const updated = useQueryStore.getState().savedQueries[0];
    expect(updated).toEqual({
      id,
      name: "Updated Name",
      query: "from events | limit 50",
      description: "Top 50 events",
      createdAt: "2026-05-01T10:00:00.000Z",
      updatedAt: "2026-05-01T12:30:00.000Z",
    });
  });

  it("deletes a saved query by id without affecting other entries", () => {
    const firstId = useQueryStore.getState().addSavedQuery({
      name: "First",
      query: "from events | limit 10",
    });
    const secondId = useQueryStore.getState().addSavedQuery({
      name: "Second",
      query: "from events | limit 20",
    });

    useQueryStore.getState().deleteSavedQuery(firstId);

    const remaining = useQueryStore.getState().savedQueries;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(secondId);
  });

  it("hydrates legacy storage snapshots without savedQueries to an empty array", async () => {
    const legacySnapshot = JSON.stringify({
      state: {
        tabs: [{ id: "tab-legacy", title: "Legacy Query", query: "from events | take 5" }],
        activeTabId: "tab-legacy",
        history: [
          {
            id: "hist-1",
            query: "from events | take 5",
            executedAt: "2026-04-01T00:00:00.000Z",
            durationMs: 12,
            rowCount: 5,
          },
        ],
      },
      version: 0,
    });

    localStorage.setItem("loza-query-store", legacySnapshot);
    await useQueryStore.persist.rehydrate();

    const state = useQueryStore.getState();
    expect(state.tabs).toEqual([
      { id: "tab-legacy", title: "Legacy Query", query: "from events | take 5" },
    ]);
    expect(state.activeTabId).toBe("tab-legacy");
    expect(state.history).toHaveLength(1);
    expect(state.savedQueries).toEqual([]);
    localStorage.removeItem("loza-query-store");
  });

  it("normalizes persisted savedQueries using legacy title field into name", async () => {
    const snapshotWithTitle = JSON.stringify({
      state: {
        tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
        activeTabId: "tab-1",
        history: [],
        savedQueries: [
          {
            id: "sq-legacy-1",
            title: "Checkout 5xx",
            query: 'from events | where service = "checkout"',
            createdAt: "2026-05-01T09:00:00.000Z",
            updatedAt: "2026-05-01T09:30:00.000Z",
          },
        ],
      },
      version: 0,
    });

    localStorage.setItem("loza-query-store", snapshotWithTitle);
    await useQueryStore.persist.rehydrate();

    expect(useQueryStore.getState().savedQueries).toEqual([
      {
        id: "sq-legacy-1",
        name: "Checkout 5xx",
        query: 'from events | where service = "checkout"',
        createdAt: "2026-05-01T09:00:00.000Z",
        updatedAt: "2026-05-01T09:30:00.000Z",
      },
    ]);
    localStorage.removeItem("loza-query-store");
  });

  it("never mutates useDashboardStore during saved query CRUD operations", () => {
    const dashboardsBefore = structuredClone(useDashboardStore.getState().dashboards);

    const id = useQueryStore.getState().addSavedQuery({
      name: "Auth failures",
      query: 'from events | where service = "auth" and level = "error"',
    });
    useQueryStore.getState().updateSavedQuery(id, {
      name: "Auth token failures",
    });
    useQueryStore.getState().deleteSavedQuery(id);

    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});
