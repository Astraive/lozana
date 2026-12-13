// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
  activeTabId: "tab-1",
  history: [],
  cachedAttributes: [],
  pinnedFacets: [...DEFAULT_PINNED_FACETS],
  savedQueries: [],
};

const initialDashboardState = useDashboardStore.getState();

describe("Query store tab titles", () => {
  beforeEach(() => {
    localStorage.clear();
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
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
});

describe("Query store pinned facets", () => {
  beforeEach(() => {
    localStorage.clear();
    useQueryStore.setState({ ...initialState, pinnedFacets: [...DEFAULT_PINNED_FACETS] });
  });

  afterEach(() => {
    useQueryStore.setState({ ...initialState, pinnedFacets: [...DEFAULT_PINNED_FACETS] });
    localStorage.clear();
  });

  it("toggles facet keys in pinnedFacets and persists them to localStorage", () => {
    expect(useQueryStore.getState().pinnedFacets).toEqual(DEFAULT_PINNED_FACETS);

    useQueryStore.getState().togglePinFacet("route");
    expect(useQueryStore.getState().pinnedFacets).toContain("route");

    useQueryStore.getState().togglePinFacet("service");
    expect(useQueryStore.getState().pinnedFacets).not.toContain("service");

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
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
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
