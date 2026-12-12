// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
  activeTabId: "tab-1",
  history: [],
  pinnedFacets: DEFAULT_PINNED_FACETS,
};

describe("Query store tab titles", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    useQueryStore.setState(initialState);
    window.localStorage.clear();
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

  it("toggles pinned facets on and off and persists them in loza-query-store", () => {
    expect(useQueryStore.getState().pinnedFacets).toContain("service");
    expect(useQueryStore.getState().pinnedFacets).not.toContain("route");

    useQueryStore.getState().togglePinFacet("route");
    expect(useQueryStore.getState().pinnedFacets).toContain("route");

    const storedAfterPin = JSON.parse(window.localStorage.getItem("loza-query-store") || "{}");
    expect(storedAfterPin.state?.pinnedFacets).toContain("route");

    useQueryStore.getState().togglePinFacet("service");
    expect(useQueryStore.getState().pinnedFacets).not.toContain("service");

    const storedAfterUnpin = JSON.parse(window.localStorage.getItem("loza-query-store") || "{}");
    expect(storedAfterUnpin.state?.pinnedFacets).not.toContain("service");
  });
});
