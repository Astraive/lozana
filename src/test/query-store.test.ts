// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PINNED_FACETS,
  EMPTY_TAB_EXECUTION,
  MAX_QUERY_TABS,
  QUERY_STORE_PERSIST_DEBOUNCE_MS,
  flushQueryStorePersistence,
  isTabResultStale,
  orderTabs,
  useQueryStore,
} from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useAppStore } from "@/stores/app.store";
import * as eventsApi from "@/lib/api/events";
import type { QueryResult } from "@/types/event";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events", isPinned: false }],
  activeTabId: "tab-1",
  history: [],
  cachedAttributes: [],
  cachedAttributesByConnection: {},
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

describe("Query store monotonic request identity and out-of-order execution", () => {
  beforeEach(() => {
    useQueryStore.setState({
      ...initialState,
      tabExecution: {},
      tabVisualState: {},
    });
    flushQueryStorePersistence();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useQueryStore.setState({
      ...initialState,
      tabExecution: {},
      tabVisualState: {},
    });
    flushQueryStorePersistence();
  });

  it("preserves monotonic requestSeq across blank tab resets and ignores delayed older results", async () => {
    const slowOldQuery = createDeferred<QueryResult>();
    const fastNewQuery = createDeferred<QueryResult>();
    const querySpy = vi
      .spyOn(eventsApi, "queryLqlEvents")
      .mockReturnValueOnce(slowOldQuery.promise)
      .mockReturnValueOnce(fastNewQuery.promise);

    // 1. Start slow older query
    const oldPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "old"');
    const oldSeq = useQueryStore.getState().getTabExecution("tab-1").requestSeq;
    expect(oldSeq).toBeGreaterThan(0);

    // 2. Reset the tab with a blank query — must advance requestSeq monotonically
    await useQueryStore.getState().executeTabQuery("tab-1", "   ");
    const blankExec = useQueryStore.getState().getTabExecution("tab-1");
    expect(blankExec.status).toBe("idle");
    expect(blankExec.data).toBeNull();
    expect(blankExec.requestSeq).toBeGreaterThan(oldSeq);

    // 3. Start a newer query on the same tab — must NOT reuse oldSeq
    const newPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "new"');
    const newSeq = useQueryStore.getState().getTabExecution("tab-1").requestSeq;
    expect(newSeq).toBeGreaterThan(blankExec.requestSeq);

    // 4. Newer query resolves first
    const newerResult: QueryResult = {
      columns: ["event"],
      rows: [{ event_id: "new-1", event: "newer_result" }],
      duration_ms: 14,
    };
    fastNewQuery.resolve(newerResult);
    await newPromise;

    expect(useQueryStore.getState().getTabExecution("tab-1").data).toEqual(newerResult);
    expect(useQueryStore.getState().history).toHaveLength(1);

    // 5. Delayed older query resolves out of order — must be discarded
    slowOldQuery.resolve({
      columns: ["event"],
      rows: [{ event_id: "old-1", event: "stale_old_result" }],
      duration_ms: 99,
    });
    await oldPromise;

    const finalExec = useQueryStore.getState().getTabExecution("tab-1");
    expect(finalExec.status).toBe("success");
    expect(finalExec.requestSeq).toBe(newSeq);
    expect(finalExec.submittedQuery).toBe('from events | where service = "new"');
    expect(finalExec.data).toEqual(newerResult);
    expect(useQueryStore.getState().history).toHaveLength(1);
    expect(querySpy).toHaveBeenCalledTimes(2);
  });

  it("ignores delayed older query failures after a blank tab reset and newer query completion", async () => {
    const slowOldQuery = createDeferred<QueryResult>();
    const fastNewQuery = createDeferred<QueryResult>();
    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockReturnValueOnce(slowOldQuery.promise)
      .mockReturnValueOnce(fastNewQuery.promise);

    const oldPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "old-err"');

    await useQueryStore.getState().executeTabQuery("tab-1", "");

    const newPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "fresh-ok"');

    const freshResult: QueryResult = {
      columns: ["event"],
      rows: [{ event_id: "fresh-1", event: "fresh_ok" }],
      duration_ms: 8,
    };
    fastNewQuery.resolve(freshResult);
    await newPromise;

    slowOldQuery.reject(new Error("delayed timeout"));
    await oldPromise;

    const finalExec = useQueryStore.getState().getTabExecution("tab-1");
    expect(finalExec.status).toBe("success");
    expect(finalExec.error).toBeNull();
    expect(finalExec.data).toEqual(freshResult);
    expect(useQueryStore.getState().history).toHaveLength(1);
  });

  it("ignores a delayed older query that finishes after closing/resetting the single tab", async () => {
    const slowOldQuery = createDeferred<QueryResult>();
    const fastNewQuery = createDeferred<QueryResult>();
    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockReturnValueOnce(slowOldQuery.promise)
      .mockReturnValueOnce(fastNewQuery.promise);

    const oldPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "before-close"');
    const oldSeq = useQueryStore.getState().getTabExecution("tab-1").requestSeq;

    // Closing the only tab resets back to default tab-1
    useQueryStore.getState().closeTab("tab-1");

    const newPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", 'from events | where service = "after-close"');
    const newSeq = useQueryStore.getState().getTabExecution("tab-1").requestSeq;
    expect(newSeq).toBeGreaterThan(oldSeq);

    const freshResult: QueryResult = {
      columns: ["event"],
      rows: [{ event_id: "after-1", event: "after_close_result" }],
      duration_ms: 11,
    };
    fastNewQuery.resolve(freshResult);
    await newPromise;

    slowOldQuery.resolve({
      columns: ["event"],
      rows: [{ event_id: "before-1", event: "stale_before_close" }],
      duration_ms: 120,
    });
    await oldPromise;

    const finalExec = useQueryStore.getState().getTabExecution("tab-1");
    expect(finalExec.status).toBe("success");
    expect(finalExec.requestSeq).toBe(newSeq);
    expect(finalExec.data).toEqual(freshResult);
    expect(useQueryStore.getState().history).toHaveLength(1);
  });
});

describe("Query store connection and query scope invalidation", () => {
  beforeEach(() => {
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      cortexUrl: "http://localhost:9312",
      apiKey: "",
      activeCollector: "",
      activeEnvironment: "production",
      activeDatabaseConnection: "",
      queryScopeRevision: 0,
      connectionStateRevision: 0,
    });
    useQueryStore.setState({
      ...initialState,
      tabExecution: {},
      tabVisualState: {},
    });
    flushQueryStorePersistence();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useQueryStore.setState({
      ...initialState,
      tabExecution: {},
      tabVisualState: {},
    });
    flushQueryStorePersistence();
  });

  it("clears all per-tab execution caches and cachedAttributes when connection/query scope changes", async () => {
    const querySpy = vi
      .spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event"],
        rows: [{ event_id: "prod-1", event: "prod_evt", attrs: { prod_only: "yes" } }],
        duration_ms: 12,
      })
      .mockResolvedValueOnce({
        columns: ["event"],
        rows: [{ event_id: "prod-2", event: "prod_tab2_evt", attrs: { prod_tab2: "yes" } }],
        duration_ms: 15,
      });

    const tab2Id = useQueryStore.getState().addTab('from events | where service = "billing"', "Query 2");
    await useQueryStore.getState().executeTabQuery("tab-1", 'from events | where service = "api"');
    await useQueryStore.getState().executeTabQuery(tab2Id, 'from events | where service = "billing"');

    expect(querySpy).toHaveBeenCalledTimes(2);
    expect(useQueryStore.getState().getTabExecution("tab-1").data?.rows).toHaveLength(1);
    expect(useQueryStore.getState().getTabExecution(tab2Id).data?.rows).toHaveLength(1);
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.prod_only", "attrs.prod_tab2"]);

    // Switching environment invalidates all tabs' caches and cached attrs
    useAppStore.getState().setActiveEnvironment("staging");
    expect(useQueryStore.getState().tabExecution).toEqual({});
    expect(useQueryStore.getState().getTabExecution("tab-1").data).toBeNull();
    expect(useQueryStore.getState().getTabExecution(tab2Id).data).toBeNull();
    expect(useQueryStore.getState().cachedAttributes).toEqual([]);

    // Re-populate in staging and verify collector, database connection, URL, API key, and reset all invalidate
    const scopeMutations: Array<() => void> = [
      () => useAppStore.getState().setActiveCollector("edge-2"),
      () => useAppStore.getState().setActiveDatabaseConnection("analytics-pg"),
      () => useAppStore.getState().setCollectorUrl("http://127.0.0.1:9308"),
      () => useAppStore.getState().setApiKey("new-session-key"),
      () => useAppStore.getState().resetConnectionDefaults(),
    ];

    for (const mutateScope of scopeMutations) {
      querySpy.mockResolvedValueOnce({
        columns: ["event"],
        rows: [{ event_id: "scoped", event: "scoped_evt", attrs: { scoped_attr: "1" } }],
        duration_ms: 5,
      });
      await useQueryStore.getState().executeTabQuery("tab-1", "from events | take 1");
      expect(useQueryStore.getState().getTabExecution("tab-1").data?.rows).toHaveLength(1);
      expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.scoped_attr"]);

      mutateScope();
      expect(useQueryStore.getState().tabExecution).toEqual({});
      expect(useQueryStore.getState().cachedAttributes).toEqual([]);
    }
  });

  it("aborts in-flight tab requests and discards late old-scope results and errors", async () => {
    const prodTab1 = createDeferred<QueryResult>();
    const prodTab2 = createDeferred<QueryResult>();
    const stagingTab1 = createDeferred<QueryResult>();
    const signals: Array<AbortSignal | undefined> = [];

    const extractSignal = (optionsOrSignal?: AbortSignal | { signal?: AbortSignal }) =>
      optionsOrSignal instanceof AbortSignal ? optionsOrSignal : optionsOrSignal?.signal;

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockImplementationOnce((_q, _p, _l, _c, optionsOrSignal) => {
        signals.push(extractSignal(optionsOrSignal));
        return prodTab1.promise;
      })
      .mockImplementationOnce((_q, _p, _l, _c, optionsOrSignal) => {
        signals.push(extractSignal(optionsOrSignal));
        return prodTab2.promise;
      })
      .mockImplementationOnce((_q, _p, _l, _c, optionsOrSignal) => {
        signals.push(extractSignal(optionsOrSignal));
        return stagingTab1.promise;
      });

    const tab2Id = useQueryStore.getState().addTab('from events | where service = "billing"', "Query 2");

    // Start in-flight queries on both tabs in production scope
    const prodPromise1 = useQueryStore.getState().executeTabQuery("tab-1", "from events | take 10");
    const prodPromise2 = useQueryStore.getState().executeTabQuery(tab2Id, "from events | take 20");
    expect(signals[0]?.aborted).toBe(false);
    expect(signals[1]?.aborted).toBe(false);

    // Switch database connection while both requests are in flight
    useAppStore.getState().setActiveDatabaseConnection("staging-db");
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(true);
    expect(useQueryStore.getState().tabExecution).toEqual({});

    // Start a fresh query in the new scope on tab-1
    const stagingPromise1 = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | take 10", "staging-db");
    expect(signals[2]?.aborted).toBe(false);

    const stagingResult: QueryResult = {
      columns: ["event"],
      rows: [{ event_id: "stg-1", event: "staging_row", attrs: { env_tag: "staging" } }],
      duration_ms: 9,
    };
    stagingTab1.resolve(stagingResult);
    await stagingPromise1;

    // Even if old-scope promises resolve or reject late, they must NOT cross into the new scope
    prodTab1.resolve({
      columns: ["event"],
      rows: [{ event_id: "prod-stale", event: "leaked_prod_row", attrs: { leaked_attr: "bad" } }],
      duration_ms: 40,
    });
    prodTab2.reject(new Error("old scope timeout"));
    await Promise.all([prodPromise1, prodPromise2]);

    const tab1Exec = useQueryStore.getState().getTabExecution("tab-1");
    expect(tab1Exec.status).toBe("success");
    expect(tab1Exec.data).toEqual(stagingResult);
    expect(useQueryStore.getState().getTabExecution(tab2Id).status).toBe("idle");
    expect(useQueryStore.getState().getTabExecution(tab2Id).error).toBeNull();
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.env_tag"]);
    expect(useQueryStore.getState().history).toHaveLength(1);
  });

  it("orders pinned tabs ahead of unpinned tabs, protects pinned tabs from closing, and trims renameTab", () => {
    const tab2 = useQueryStore.getState().addTab("from events | limit 5", "Latency P95");
    const tab3 = useQueryStore.getState().addTab("from events | limit 2", "Error Rate");

    useQueryStore.getState().pinTab(tab3);
    expect(useQueryStore.getState().tabs.map((t) => t.id)).toEqual([tab3, "tab-1", tab2]);

    // Pinned tab cannot be closed
    useQueryStore.getState().closeTab(tab3);
    expect(useQueryStore.getState().tabs.some((t) => t.id === tab3)).toBe(true);

    // Unpinning allows closing
    useQueryStore.getState().pinTab(tab3);
    useQueryStore.getState().closeTab(tab3);
    expect(useQueryStore.getState().tabs.some((t) => t.id === tab3)).toBe(false);

    // renameTab trims whitespace and ignores blank titles
    useQueryStore.getState().renameTab("tab-1", "  Checkout 5xx  ");
    expect(useQueryStore.getState().tabs.find((t) => t.id === "tab-1")?.title).toBe("Checkout 5xx");
    useQueryStore.getState().renameTab("tab-1", "   ");
    expect(useQueryStore.getState().tabs.find((t) => t.id === "tab-1")?.title).toBe("Checkout 5xx");

    // orderTabs handles legacy tabs where isPinned is undefined
    const legacyTabs = [
      { id: "a", title: "A", query: "from events" },
      { id: "b", title: "B", query: "from events", isPinned: true },
    ];
    expect(orderTabs(legacyTabs).map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("detects stale results on query or connection edits and records connection, diagnostics, and positive failure latency in history", async () => {
    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "evt-1" }],
        duration_ms: 19,
      })
      .mockRejectedValueOnce(
        new eventsApi.LqlQueryError("compile failed", 400, [
          { message: "Unknown column 'bad_col' in where clause" },
        ]),
      );

    await useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events", "analytics-pg");

    useQueryStore.getState().updateActiveTabConnection("analytics-pg");
    let tab1 = useQueryStore.getState().tabs[0];
    let exec1 = useQueryStore.getState().getTabExecution("tab-1");
    expect(isTabResultStale(tab1, exec1)).toBe(false);
    expect(isTabResultStale(tab1, EMPTY_TAB_EXECUTION)).toBe(false);

    // Changing connection makes results stale
    useQueryStore.getState().updateActiveTabConnection("");
    tab1 = useQueryStore.getState().tabs[0];
    expect(isTabResultStale(tab1, exec1)).toBe(true);

    // Restoring connection and editing query also makes results stale
    useQueryStore.getState().updateActiveTabConnection("analytics-pg");
    useQueryStore.getState().updateActiveTabQuery("from events | take 5");
    tab1 = useQueryStore.getState().tabs[0];
    expect(isTabResultStale(tab1, exec1)).toBe(true);

    // Execute failing query and verify history records diagnostic message, connection, and positive latency
    await useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where bad_col = 1", "analytics-pg");

    exec1 = useQueryStore.getState().getTabExecution("tab-1");
    expect(exec1.status).toBe("error");
    expect(exec1.durationMs).toBeGreaterThan(0);

    const [failedEntry, okEntry] = useQueryStore.getState().history;
    expect(okEntry.connection).toBe("analytics-pg");
    expect(okEntry.durationMs).toBe(19);
    expect(failedEntry.connection).toBe("analytics-pg");
    expect(failedEntry.durationMs).toBeGreaterThan(0);
    expect(failedEntry.error).toBe("Unknown column 'bad_col' in where clause");
  });

  it("isolates cached attributes across two per-tab connections and preserves per-tab pagination", async () => {
    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "a-1", attrs: { only_a_page1: "1" } }],
        duration_ms: 10,
        has_more: true,
        next_cursor: "cursor-a-2",
      })
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "b-1", attrs: { only_b: "1" } }],
        duration_ms: 12,
        has_more: false,
      })
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "a-2", attrs: { only_a_page2: "2" } }],
        duration_ms: 9,
        has_more: false,
      });

    useQueryStore.getState().updateActiveTabConnection("conn-a");
    await useQueryStore.getState().executeTabQuery("tab-1", "from events | take 1", "conn-a");

    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual(["attrs.only_a_page1"]);
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.only_a_page1"]);

    // Add Tab 2 on conn-b: switching to conn-b must not suggest conn-a attributes
    const tab2Id = useQueryStore
      .getState()
      .addTab("from events | take 1", "Query 2", { connection: "conn-b" });
    expect(useQueryStore.getState().cachedAttributes).toEqual([]);
    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual([]);

    await useQueryStore.getState().executeTabQuery(tab2Id, "from events | take 1", "conn-b");
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.only_b"]);
    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual(["attrs.only_b"]);
    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual(["attrs.only_a_page1"]);

    // Paginate Tab 1 (conn-a) while preserving both pages and without contaminating conn-b
    await useQueryStore.getState().fetchNextTabPage("tab-1");
    expect(useQueryStore.getState().getTabExecution("tab-1").pages).toHaveLength(2);
    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual([
      "attrs.only_a_page1",
      "attrs.only_a_page2",
    ]);
    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual(["attrs.only_b"]);
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.only_b"]);

    // Switching back to Tab 1 restores conn-a suggestions
    useQueryStore.getState().setActiveTabId("tab-1");
    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.only_a_page1",
      "attrs.only_a_page2",
    ]);

    // Collector/environment scope change clears all connection buckets
    useAppStore.getState().setActiveEnvironment("staging");
    expect(useQueryStore.getState().cachedAttributes).toEqual([]);
    expect(useQueryStore.getState().cachedAttributesByConnection).toEqual({});
    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual([]);
    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual([]);
  });

  it("prevents late out-of-order responses from connection A from contaminating connection B", async () => {
    const slowConnA = createDeferred<QueryResult>();
    const fastConnB = createDeferred<QueryResult>();
    const sameTabSlowA = createDeferred<QueryResult>();
    const sameTabFastB = createDeferred<QueryResult>();

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockReturnValueOnce(slowConnA.promise)
      .mockReturnValueOnce(fastConnB.promise)
      .mockReturnValueOnce(sameTabSlowA.promise)
      .mockReturnValueOnce(sameTabFastB.promise);

    // 1. Two tabs: Tab 1 starts slow query on conn-a, user switches to Tab 2 on conn-b
    useQueryStore.getState().updateActiveTabConnection("conn-a");
    const tab1Promise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | take 5", "conn-a");

    const tab2Id = useQueryStore
      .getState()
      .addTab("from events | take 5", "Query 2", { connection: "conn-b" });
    const tab2Promise = useQueryStore
      .getState()
      .executeTabQuery(tab2Id, "from events | take 5", "conn-b");

    fastConnB.resolve({
      columns: ["event_id"],
      rows: [{ event_id: "b-fast", attrs: { b_only_attr: "yes" } }],
      duration_ms: 7,
    });
    await tab2Promise;

    // Late conn-a response resolves while Tab 2 (conn-b) is active
    slowConnA.resolve({
      columns: ["event_id"],
      rows: [{ event_id: "a-late", attrs: { a_late_attr: "yes" } }],
      duration_ms: 85,
    });
    await tab1Promise;

    // conn-b stays uncontaminated; conn-a keeps its own bucket
    expect(useQueryStore.getState().cachedAttributes).toEqual(["attrs.b_only_attr"]);
    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual(["attrs.b_only_attr"]);
    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual(["attrs.a_late_attr"]);

    // 2. Same tab switches connection from conn-a to conn-b while conn-a is in flight:
    //    superseded conn-a response is discarded and never enters any attribute bucket
    useQueryStore.getState().setActiveTabId("tab-1");
    const supersededA = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | take 10", "conn-a");

    useQueryStore.getState().updateActiveTabConnection("conn-b");
    const newerB = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | take 10", "conn-b");

    sameTabFastB.resolve({
      columns: ["event_id"],
      rows: [{ event_id: "b-newer", attrs: { b_newer_attr: "ok" } }],
      duration_ms: 6,
    });
    await newerB;

    sameTabSlowA.resolve({
      columns: ["event_id"],
      rows: [{ event_id: "a-superseded", attrs: { a_superseded_leak: "bad" } }],
      duration_ms: 140,
    });
    await supersededA;

    expect(useQueryStore.getState().getCachedAttributes("conn-b")).toEqual([
      "attrs.b_newer_attr",
      "attrs.b_only_attr",
    ]);
    expect(useQueryStore.getState().getCachedAttributes("conn-a")).toEqual(["attrs.a_late_attr"]);
    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.b_newer_attr",
      "attrs.b_only_attr",
    ]);
  });
});
