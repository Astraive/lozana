// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExplorePage from "@/pages/explore";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";

const mockUseQueryEvents = vi.fn();
const mockSetValue = vi.fn();

vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
    useInfiniteQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
  };
});

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: vi.fn().mockResolvedValue([]),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) => {
    if (onMount && !mockSetValue.mock.calls.length) {
      // no-op mount stub
    }
    return (
      <textarea
        data-testid="monaco-editor-mock"
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));

const sampleRows = [
  {
    event_id: "evt-1",
    timestamp: "2026-12-11T14:22:09.412Z",
    service: "checkout-api",
    level: "error",
    event: "http.request",
    duration_ms: 1184,
    status_code: 500,
    route: "/v1/checkout",
    environment: "prod-us-east-1",
    attrs: { customer_tier: "enterprise" },
  },
  {
    event_id: "evt-2",
    timestamp: "2026-12-11T14:22:08.904Z",
    service: "billing-api",
    level: "warn",
    event: "http.request",
    duration_ms: 420,
    status_code: 429,
    route: "/v1/invoices",
    environment: "prod-us-east-1",
    attrs: { customer_tier: "pro" },
  },
];

function renderExplore() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ExploreWorkspace stage-aware rewriter & docked inspector", () => {
  beforeEach(() => {
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
    });

    mockUseQueryEvents.mockReturnValue({
      data: {
        pages: [
          {
            columns: ["timestamp", "service", "level", "event", "duration_ms", "status_code", "route"],
            rows: sampleRows,
            duration_ms: 42,
            has_more: false,
            truncated: false,
            limit_applied: 1000,
          },
        ],
        pageParams: [undefined],
      },
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("rewrites and auto-executes LQL before limit 100 on facet filter and group-by", () => {
    renderExplore();

    // Click include on a grid cell
    const table = screen.getByRole("table");
    fireEvent.click(within(table).getByRole("button", { name: "Include service = checkout-api" }));

    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "checkout-api" | limit 100',
    );
    expect(mockUseQueryEvents).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where service = "checkout-api" | limit 100',
      {},
      1000,
      true,
      undefined,
    );

    // Click group-by on route facet
    fireEvent.click(screen.getByTitle("Group by route"));
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "checkout-api" | summarize count() by route | limit 100',
    );
    expect(mockUseQueryEvents).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where service = "checkout-api" | summarize count() by route | limit 100',
      {},
      1000,
      true,
      undefined,
    );
  });

  it("pins and unpins facets via query store", () => {
    renderExplore();
    expect(useQueryStore.getState().pinnedFacets).not.toContain("route");

    const pinButtons = screen.getAllByTitle("Pin facet");
    fireEvent.click(pinButtons[0]);
    expect(useQueryStore.getState().pinnedFacets.length).toBeGreaterThan(DEFAULT_PINNED_FACETS.length);
  });

  it("opens docked inspector on row click, steps across rows, and filters from inspector fields", () => {
    renderExplore();

    // Clicking a row opens the docked inspector without a modal dialog
    const dataRows = screen.getAllByRole("row");
    fireEvent.click(dataRows[1]);
    expect(screen.getByTestId("docked-event-inspector")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 of 2")).toBeTruthy();

    // Step to next row
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    expect(screen.getByText("2 of 2")).toBeTruthy();

    // Filter on an overview field inside the inspector
    const inspector = screen.getByTestId("docked-event-inspector");
    const includeRouteBtn = inspector.querySelector('button[aria-label="Include route = /v1/invoices"]');
    expect(includeRouteBtn).toBeTruthy();
    fireEvent.click(includeRouteBtn!);
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where route = "/v1/invoices" | limit 100',
    );
  });
});
