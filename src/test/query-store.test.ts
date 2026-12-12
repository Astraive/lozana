// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryStore } from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
  activeTabId: "tab-1",
  history: [],
  savedQueries: [],
};

const initialDashboardState = useDashboardStore.getState();

describe("Query store tab titles", () => {
  beforeEach(() => {
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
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

describe("Query store savedQueries", () => {
  beforeEach(() => {
    useQueryStore.setState(initialState);
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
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
