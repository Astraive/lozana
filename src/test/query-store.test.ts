// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PINNED_FACETS,
  MAX_QUERY_TABS,
  MAX_TAB_RESULT_ROWS,
  QUERY_STORE_PERSIST_DEBOUNCE_MS,
  flushQueryStorePersistence,
  getTabRuntime,
  isTabResultStale,
  orderTabs,
  selectPersistedQueryState,
  useQueryStore,
} from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import * as eventsApi from "@/lib/api/events";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events", isPinned: false }],
  activeTabId: "tab-1",
  history: [],
  tabRuntimes: {},
  cachedAttributes: [],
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
    ]);

    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.datacenter",
      "attrs.region",
      "attrs.tenant.tier",
    ]);

    // Subsequent runs merge into the session cache without duplicates
    useQueryStore.getState().cacheAttributesFromRows([
      { attrs: { region: "eu-west", cluster: "prod-2" } },
    ]);

    expect(useQueryStore.getState().cachedAttributes).toEqual([
      "attrs.cluster",
      "attrs.datacenter",
      "attrs.region",
      "attrs.tenant.tier",
    ]);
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
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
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

describe("Query store savedQueries CRUD and isolation", () => {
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

  it("saves, updates, and deletes saved queries while preserving createdAt and trimming input", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T10:00:00.000Z"));

    const saved = useQueryStore.getState().saveQuery({
      title: "  Checkout 5xx Errors  ",
      query: '  from events | where service = "checkout" and status_code >= 500  ',
    });

    expect(saved).not.toBeNull();
    expect(saved!.title).toBe("Checkout 5xx Errors");
    expect(saved!.query).toBe('from events | where service = "checkout" and status_code >= 500');
    expect(saved!.createdAt).toBe("2026-12-11T10:00:00.000Z");
    expect(saved!.updatedAt).toBe("2026-12-11T10:00:00.000Z");
    expect(useQueryStore.getState().savedQueries).toHaveLength(1);

    vi.setSystemTime(new Date("2026-12-11T10:15:00.000Z"));
    const updated = useQueryStore.getState().updateSavedQuery(saved!.id, {
      title: "  Checkout 5xx by Route  ",
      query: 'from events | where service = "checkout" | summarize count() by route',
    });

    expect(updated).toBe(true);
    const afterUpdate = useQueryStore.getState().savedQueries[0]!;
    expect(afterUpdate.title).toBe("Checkout 5xx by Route");
    expect(afterUpdate.query).toBe(
      'from events | where service = "checkout" | summarize count() by route'
    );
    expect(afterUpdate.createdAt).toBe("2026-12-11T10:00:00.000Z");
    expect(afterUpdate.updatedAt).toBe("2026-12-11T10:15:00.000Z");

    useQueryStore.getState().deleteSavedQuery(saved!.id);
    expect(useQueryStore.getState().savedQueries).toHaveLength(0);
  });

  it("rejects empty title or query on save and update", () => {
    expect(useQueryStore.getState().saveQuery({ title: "   ", query: "from events" })).toBeNull();
    expect(useQueryStore.getState().saveQuery({ title: "Valid", query: "   " })).toBeNull();
    expect(useQueryStore.getState().savedQueries).toHaveLength(0);

    const saved = useQueryStore.getState().saveQuery({
      title: "Initial",
      query: "from events | limit 10",
    })!;

    expect(useQueryStore.getState().updateSavedQuery(saved.id, { title: "   " })).toBe(false);
    expect(useQueryStore.getState().updateSavedQuery(saved.id, { query: "" })).toBe(false);
    expect(useQueryStore.getState().updateSavedQuery("nonexistent", { title: "New" })).toBe(false);
    expect(useQueryStore.getState().savedQueries[0]!.title).toBe("Initial");
  });

  it("migrates legacy persisted loza-query-store payloads without savedQueries to an empty array", async () => {
    localStorage.setItem(
      "loza-query-store",
      JSON.stringify({
        state: {
          tabs: [{ id: "tab-legacy", title: "Legacy Tab", query: "from events | limit 5" }],
          activeTabId: "tab-legacy",
          history: [],
        },
        version: 0,
      })
    );

    await useQueryStore.persist.rehydrate();

    expect(useQueryStore.getState().tabs[0]!.id).toBe("tab-legacy");
    expect(useQueryStore.getState().savedQueries).toEqual([]);

    const saved = useQueryStore.getState().saveQuery({
      title: "Persisted Query",
      query: "from events | limit 5",
    });
    expect(saved).not.toBeNull();
    flushQueryStorePersistence();

    const raw = localStorage.getItem("loza-query-store");
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as { state: { savedQueries?: unknown[] } };
    expect(parsed.state.savedQueries).toHaveLength(1);
    expect(useQueryStore.persist.getOptions().name).toBe("loza-query-store");
  });

  it("never mutates useDashboardStore during saved query CRUD operations", () => {
    const dashboardsBefore = structuredClone(useDashboardStore.getState().dashboards);

    const saved = useQueryStore.getState().saveQuery({
      title: "Auth failures",
      query: 'from events | where service = "auth" and level = "error"',
    })!;
    useQueryStore.getState().updateSavedQuery(saved.id, {
      title: "Auth token failures",
    });
    useQueryStore.getState().deleteSavedQuery(saved.id);

    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});
