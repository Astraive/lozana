import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useQueryStore } from "@/stores/query.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events" }],
  activeTabId: "tab-1",
  history: [],
};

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
