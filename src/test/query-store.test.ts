// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PINNED_FACETS,
  MAX_QUERY_TABS,
  MAX_TAB_RESULT_ROWS,
  QUERY_STORE_PERSIST_DEBOUNCE_MS,
  flushQueryStorePersistence,
  getTabRuntime,
  isLatestTabRequest,
  isTabResultStale,
  orderTabs,
  selectPersistedQueryState,
  useQueryStore,
} from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import { useDashboardStore } from "@/stores/dashboard.store";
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
  tabRuntimes: {},
  tabGenerations: {},
  cachedAttributes: [],
  cachedAttributesRevision: null,
  pinnedFacets: [...DEFAULT_PINNED_FACETS],
  savedQueries: [],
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

describe("Query store per-tab runtime state and imperative execution", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeEnvironment: "production",
      activeCollector: "",
      activeDatabaseConnection: "",
      queryScopeRevision: 0,
    });
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    useAppStore.setState({
      activeEnvironment: "production",
      activeCollector: "",
      activeDatabaseConnection: "",
      queryScopeRevision: 0,
    });
    useQueryStore.setState(initialState);
    vi.restoreAllMocks();
  });

  it("excludes tabRuntimes from persisted partialize output", () => {
    useQueryStore.setState({
      tabRuntimes: {
        "tab-1": {
          ...getTabRuntime({}, "tab-1"),
          rows: [{ event_id: "evt-1" }],
          columns: ["event_id"],
          submittedQuery: "from events",
        },
      },
    });

    const persisted = selectPersistedQueryState(useQueryStore.getState()) as Record<string, unknown>;
    expect(persisted).toHaveProperty("tabs");
    expect(persisted).toHaveProperty("activeTabId");
    expect(persisted).toHaveProperty("history");
    expect(persisted).toHaveProperty("pinnedFacets");
    expect(persisted).toHaveProperty("savedQueries");
    expect(persisted).not.toHaveProperty("tabRuntimes");
    expect(persisted).not.toHaveProperty("tabGenerations");
  });

  it("handles legacy tabs where connection, activeView, and isPinned are undefined", () => {
    const legacyTab = { id: "legacy-1", title: "Legacy", query: "from events | limit 10" };
    useQueryStore.setState({ tabs: [legacyTab], activeTabId: "legacy-1", tabRuntimes: {} });

    const ordered = orderTabs(useQueryStore.getState().tabs);
    expect(ordered).toEqual([legacyTab]);
    const runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "legacy-1");
    expect(runtime.submittedQuery).toBeNull();
    expect(isTabResultStale(legacyTab, runtime)).toBe(false);
  });

  it("sorts pinned tabs ahead of unpinned tabs and prevents closing pinned tabs", () => {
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
  });

  it("renames tabs and ignores blank titles", () => {
    useQueryStore.getState().renameTab("tab-1", "  Checkout 5xx  ");
    expect(useQueryStore.getState().tabs[0].title).toBe("Checkout 5xx");

    useQueryStore.getState().renameTab("tab-1", "   ");
    expect(useQueryStore.getState().tabs[0].title).toBe("Checkout 5xx");
  });

  it("clears runtime entry when closing a tab", async () => {
    vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["event_id"],
      rows: [{ event_id: "evt-1" }],
      duration_ms: 19,
    });

    const tab2 = useQueryStore.getState().addTab("from events | limit 1", "Temp");
    await useQueryStore.getState().executeTabQuery(tab2, "from events | limit 1", "analytics-pg");
    expect(useQueryStore.getState().tabRuntimes[tab2]?.rows).toHaveLength(1);

    useQueryStore.getState().closeTab(tab2);
    expect(useQueryStore.getState().tabRuntimes[tab2]).toBeUndefined();
  });

  it("records positive wall-clock durationMs, connection, and error message on failed executions", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => {
      now += 148;
      return now;
    });
    vi.spyOn(eventsApi, "queryLqlEvents").mockRejectedValue(
      new eventsApi.LqlQueryError("compile failed", 400, [
        { message: "Unknown column 'status_cod' in where clause" },
      ])
    );

    await useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where status_cod >= 500", "analytics-pg");

    const runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(runtime.isLoading).toBe(false);
    expect(runtime.durationMs).toBe(148);
    expect(runtime.error).toBeInstanceOf(eventsApi.LqlQueryError);
    expect(runtime.rows).toEqual([]);

    const history = useQueryStore.getState().history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      query: "from events | where status_cod >= 500",
      connection: "analytics-pg",
      durationMs: 148,
      rowCount: 0,
      error: "Unknown column 'status_cod' in where clause",
    });
  });

  it("ignores out-of-order responses from superseded executions in the same tab", async () => {
    let resolveFirst!: (val: { columns: string[]; rows: Record<string, unknown>[]; duration_ms: number }) => void;
    let resolveSecond!: (val: { columns: string[]; rows: Record<string, unknown>[]; duration_ms: number }) => void;

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    const firstPromise = useQueryStore.getState().executeTabQuery("tab-1", "from events | limit 1");
    const secondPromise = useQueryStore.getState().executeTabQuery("tab-1", "from events | limit 2");

    // Second finishes first
    resolveSecond({
      columns: ["event_id"],
      rows: [{ event_id: "second-1" }, { event_id: "second-2" }],
      duration_ms: 12,
    });
    await secondPromise;

    // First finishes late and must be ignored
    resolveFirst({
      columns: ["event_id"],
      rows: [{ event_id: "first-stale" }],
      duration_ms: 99,
    });
    await firstPromise;

    const runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(runtime.submittedQuery).toBe("from events | limit 2");
    expect(runtime.rows).toEqual([{ event_id: "second-1" }, { event_id: "second-2" }]);
    expect(useQueryStore.getState().history).toHaveLength(1);
    expect(useQueryStore.getState().history[0].query).toBe("from events | limit 2");
  });

  it("ignores late results and errors from a closed last tab even after the recreated tab starts a new request", async () => {
    let resolveClosedTab!: (val: {
      columns: string[];
      rows: Record<string, unknown>[];
      duration_ms: number;
    }) => void;
    let resolveNewTab!: (val: {
      columns: string[];
      rows: Record<string, unknown>[];
      duration_ms: number;
    }) => void;
    let rejectSecondClosedTab!: (err: Error) => void;

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveClosedTab = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNewTab = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSecondClosedTab = reject;
          })
      )
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "gen-2-fresh" }],
        duration_ms: 8,
      });

    // 1. Start a slow query on the only tab ("tab-1", generation 0, seq 1)
    const closedTabPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where gen = 0");

    // 2. Close the last tab — recreates "tab-1" and resets tabRuntimes
    useQueryStore.getState().closeTab("tab-1");
    expect(useQueryStore.getState().tabs.map((t) => t.id)).toEqual(["tab-1"]);
    expect(useQueryStore.getState().tabRuntimes["tab-1"]).toBeUndefined();

    // 3. Start a new query on the recreated "tab-1" (generation 1, seq 1)
    const newTabPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where gen = 1");

    // 4. New tab's query finishes first
    resolveNewTab({
      columns: ["event_id"],
      rows: [{ event_id: "gen-1-fresh" }],
      duration_ms: 14,
    });
    await newTabPromise;

    // 5. Closed tab's slow query finishes late — must NOT overwrite recreated tab or history
    resolveClosedTab({
      columns: ["event_id"],
      rows: [{ event_id: "gen-0-stale" }],
      duration_ms: 250,
    });
    await closedTabPromise;

    const gen1Runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(gen1Runtime.submittedQuery).toBe("from events | where gen = 1");
    expect(gen1Runtime.rows).toEqual([{ event_id: "gen-1-fresh" }]);
    expect(gen1Runtime.error).toBeNull();
    expect(useQueryStore.getState().history).toHaveLength(1);
    expect(useQueryStore.getState().history[0].query).toBe("from events | where gen = 1");

    // 6. Also verify late rejection from a closed last tab does not overwrite the recreated tab
    const secondClosedPromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where gen = 1-failing");
    useQueryStore.getState().closeTab("tab-1");

    await useQueryStore.getState().executeTabQuery("tab-1", "from events | where gen = 2");

    rejectSecondClosedTab(new Error("stale network failure"));
    await secondClosedPromise;

    const gen2Runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(gen2Runtime.submittedQuery).toBe("from events | where gen = 2");
    expect(gen2Runtime.rows).toEqual([{ event_id: "gen-2-fresh" }]);
    expect(gen2Runtime.error).toBeNull();
    expect(useQueryStore.getState().history).toHaveLength(2);
    expect(useQueryStore.getState().history[0].query).toBe("from events | where gen = 2");
  });

  it("clears old-scope results and rejects stale in-flight responses on app query-scope change", async () => {
    expect(
      isLatestTabRequest(
        { scopeRevision: 0, generation: 1, seq: 1 },
        { scopeRevision: 1, generation: 1, seq: 1 }
      )
    ).toBe(false);

    let resolveOldScope!: (val: {
      columns: string[];
      rows: Record<string, unknown>[];
      duration_ms: number;
    }) => void;
    let rejectOldScope!: (err: Error) => void;

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event_id", "attrs.region"],
        rows: [{ event_id: "prod-row-1", attrs: { region: "us-east-prod" } }],
        duration_ms: 15,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldScope = resolve;
          })
      )
      .mockResolvedValueOnce({
        columns: ["event_id"],
        rows: [{ event_id: "staging-row-1" }],
        duration_ms: 11,
      })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectOldScope = reject;
          })
      );

    // Populate tab-1 with completed results and tab-2 with an in-flight request in scope 0
    const tab2 = useQueryStore.getState().addTab("from events | limit 5", "Tab 2");
    await useQueryStore.getState().executeTabQuery("tab-1", "from events | where env = 'prod'");
    expect(getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1").rows).toHaveLength(1);
    expect(useQueryStore.getState().cachedAttributes).toContain("attrs.region");

    const inflightOldScopePromise = useQueryStore
      .getState()
      .executeTabQuery(tab2, "from events | where env = 'prod-slow'");
    expect(getTabRuntime(useQueryStore.getState().tabRuntimes, tab2).isLoading).toBe(true);

    // Trigger an app query-scope change (environment switch increments queryScopeRevision)
    useAppStore.getState().setActiveEnvironment("staging");

    // Old-scope results, loading states, and cached attributes must be cleared immediately
    expect(useQueryStore.getState().tabRuntimes).toEqual({});
    expect(useQueryStore.getState().cachedAttributes).toEqual([]);
    expect(getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1").rows).toEqual([]);
    expect(getTabRuntime(useQueryStore.getState().tabRuntimes, tab2).isLoading).toBe(false);

    // Start and complete a new-scope query on tab-2
    await useQueryStore.getState().executeTabQuery(tab2, "from events | where env = 'staging'");
    expect(getTabRuntime(useQueryStore.getState().tabRuntimes, tab2).rows).toEqual([
      { event_id: "staging-row-1" },
    ]);

    // Old-scope in-flight request resolves late — must be rejected without overwriting or polluting history/cache
    resolveOldScope({
      columns: ["event_id"],
      rows: [{ event_id: "prod-stale-late", attrs: { secret_tenant: "old" } }],
      duration_ms: 210,
    });
    await inflightOldScopePromise;

    const tab2Runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, tab2);
    expect(tab2Runtime.submittedQuery).toBe("from events | where env = 'staging'");
    expect(tab2Runtime.rows).toEqual([{ event_id: "staging-row-1" }]);
    expect(useQueryStore.getState().cachedAttributes).not.toContain("attrs.secret_tenant");
    expect(useQueryStore.getState().history.map((h) => h.query)).toEqual([
      "from events | where env = 'staging'",
      "from events | where env = 'prod'",
    ]);

    // Also verify late rejection after another scope change is ignored and leaves runtime cleared
    const failingOldScopePromise = useQueryStore
      .getState()
      .executeTabQuery("tab-1", "from events | where env = 'staging-failing'");
    useAppStore.getState().setActiveCollector("collector-b");
    expect(useQueryStore.getState().tabRuntimes).toEqual({});

    rejectOldScope(new Error("stale collector error"));
    await failingOldScopePromise;

    const clearedTab1 = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(clearedTab1.submittedQuery).toBeNull();
    expect(clearedTab1.error).toBeNull();
    expect(clearedTab1.rows).toEqual([]);
    expect(useQueryStore.getState().history).toHaveLength(2);
  });

  it("caps stored per-tab results to 1000 rows", async () => {
    const oversizedRows = Array.from({ length: MAX_TAB_RESULT_ROWS + 50 }, (_, i) => ({
      event_id: `evt-${i}`,
    }));
    vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["event_id"],
      rows: oversizedRows,
      duration_ms: 35,
    });

    await useQueryStore.getState().executeTabQuery("tab-1", "from events");

    const runtime = getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1");
    expect(runtime.rows).toHaveLength(MAX_TAB_RESULT_ROWS);
    expect(useQueryStore.getState().history[0].rowCount).toBe(MAX_TAB_RESULT_ROWS);
  });

  it("detects stale results when editor query or connection changes after a run", async () => {
    vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["event_id"],
      rows: [{ event_id: "evt-1" }],
      duration_ms: 24,
    });

    await useQueryStore.getState().executeTabQuery("tab-1", "from events", "");
    expect(
      isTabResultStale(
        useQueryStore.getState().tabs[0],
        getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1")
      )
    ).toBe(false);

    useQueryStore.getState().updateActiveTabQuery('from events | where level = "error"');
    expect(
      isTabResultStale(
        useQueryStore.getState().tabs[0],
        getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1")
      )
    ).toBe(true);

    useQueryStore.getState().updateActiveTabQuery("from events");
    useQueryStore.getState().updateActiveTabConnection("analytics-pg");
    expect(
      isTabResultStale(
        useQueryStore.getState().tabs[0],
        getTabRuntime(useQueryStore.getState().tabRuntimes, "tab-1")
      )
    ).toBe(true);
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
});
