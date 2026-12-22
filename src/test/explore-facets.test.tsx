// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const { mockQueryLqlEvents, mockToastSuccess, mockToastError } = vi.hoisted(() => ({
  mockQueryLqlEvents: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value }: { value?: string }) => (
    <textarea data-testid="mock-monaco" readOnly value={value ?? ""} />
  ),
}));

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    queryLqlEvents: (...args: unknown[]) => mockQueryLqlEvents(...args),
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
    checkLqlQuery: vi.fn().mockResolvedValue({ ok: true, diagnostics: [] }),
  };
});

vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useCollectorSchema: () => ({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
    }),
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
  },
}));

import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";

const SAMPLE_ROWS = [
  {
    event_id: "evt-1",
    timestamp: "2025-05-12T14:22:18.412Z",
    service: "checkout",
    level: "error",
    event: "http.request",
    attrs: {
      region: "us-east",
      http: { host: "api.loza.dev" },
    },
  },
];

describe("ExplorePage instant facet execution", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
    });
    mockQueryLqlEvents.mockResolvedValue({
      rows: SAMPLE_ROWS,
      columns: ["timestamp", "service", "level", "event"],
      duration_ms: 18,
      has_more: false,
      truncated: false,
    });
  });

  it("rewrites where before limit 100, executes immediately, and supports one-click chip removal", async () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("checkout").length).toBeGreaterThan(0);
    });

    // Click include (+) on service = checkout
    const checkoutRow = screen.getAllByText("checkout")[0].closest("div");
    const includeBtn = checkoutRow?.querySelector('button[title="Filter include"]');
    expect(includeBtn).toBeTruthy();
    fireEvent.click(includeBtn!);

    const expectedQuery = 'from events | where service = "checkout" | limit 100';
    expect(useQueryStore.getState().getActiveQuery()).toBe(expectedQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout" | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Active filter chip should be visible
    const chipStrip = screen.getByTestId("active-query-chips");
    expect(chipStrip.textContent).toContain("service = checkout");

    // Removing the chip restores the query without the filter and re-executes immediately
    const removeChipBtn = screen.getByRole("button", { name: /Remove service = checkout/i });
    fireEvent.click(removeChipBtn);

    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 100");
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | limit 100",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });
  });

  it("replaces an active summarize stage on Group by and restores the prior query via Undo", async () => {
    const initialAggQuery = "from events | summarize count() by level | sort level asc | limit 50";
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: initialAggQuery, isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
    });

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Group by service")).toBeTruthy();
    });

    // Click Group by on service
    const groupByServiceBtn = screen.getByTitle("Group by service");
    fireEvent.click(groupByServiceBtn);

    const replacedQuery = "from events | summarize count() by service | limit 50";
    expect(useQueryStore.getState().getActiveQuery()).toBe(replacedQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | summarize count() by service | limit 50",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Toast should offer an Undo action that restores the previous query
    expect(mockToastSuccess).toHaveBeenCalled();
    const toastCall = mockToastSuccess.mock.calls.at(-1);
    const toastOptions = toastCall?.[1] as { action?: { label: string; onClick: () => void } };
    expect(toastOptions?.action?.label).toBe("Undo");

    act(() => {
      toastOptions.action!.onClick();
    });
    expect(useQueryStore.getState().getActiveQuery()).toBe(initialAggQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | summarize count() by level | sort level asc | limit 50",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });
  });

  it("uses action names without a pressed state when switching editor modes", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const openBuilder = screen.getByRole("button", { name: "Visual Builder" });
    expect(openBuilder.getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(openBuilder);

    const returnToMonaco = screen.getByRole("button", { name: "Monaco Mode" });
    expect(returnToMonaco.getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(returnToMonaco);
    expect(screen.getByRole("button", { name: "Visual Builder" })).toBeTruthy();
  });

  it("reports the active result view through each button's pressed state only", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const resultViews = screen.getByRole("group", { name: "Result view" });
    const table = within(resultViews).getByRole("button", { name: "Table" });
    const json = within(resultViews).getByRole("button", { name: "JSON" });
    expect(table.getAttribute("aria-pressed")).toBe("true");
    expect(json.getAttribute("aria-pressed")).toBe("false");
    expect(table.getAttribute("aria-selected")).toBeNull();
    expect(json.getAttribute("aria-selected")).toBeNull();
    fireEvent.click(json);
    expect(table.getAttribute("aria-pressed")).toBe("false");
    expect(json.getAttribute("aria-pressed")).toBe("true");
  });
});
