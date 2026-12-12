import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useQueryStore,
  getTabRuntime,
  isTabResultStale,
  orderTabs,
  selectPersistedQueryState,
  MAX_TAB_RESULT_ROWS,
} from "@/stores/query.store";
import * as eventsApi from "@/lib/api/events";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
  activeTabId: "tab-1",
  history: [],
  tabRuntimes: {},
};

describe("Query store tab titles", () => {
  beforeEach(() => {
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
    vi.restoreAllMocks();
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
