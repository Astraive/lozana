import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_QUERY_TABS,
  QUERY_STORE_PERSIST_DEBOUNCE_MS,
  flushQueryStorePersistence,
  useQueryStore,
} from "@/stores/query.store";

const initialState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: "from events", isPinned: false }],
  activeTabId: "tab-1",
  history: [],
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

describe("Query store tab titles, bounds, and debounced persistence", () => {
  beforeEach(() => {
    flushQueryStorePersistence();
    useQueryStore.setState(initialState);
  });

  afterEach(() => {
    flushQueryStorePersistence();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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
