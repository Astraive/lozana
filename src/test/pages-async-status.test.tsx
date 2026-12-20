// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/pages/overview";
import ExplorePage from "@/pages/explore";
import TracesPage from "@/pages/traces";
import ServicesPage from "@/pages/services";
import IncidentsPage from "@/pages/incidents";

const mockUseCollectorHealth = vi.fn();
const mockUseTopServices = vi.fn();
const mockUseTopErrors = vi.fn();
const mockUseErrorSummary = vi.fn();
const mockUseEventsOverTime = vi.fn();
const mockUseQueryEvents = vi.fn();
const mockUseInfiniteQueryEvents = vi.fn();
const mockUseTraceEvents = vi.fn();
const mockUseDistinctServices = vi.fn();
const mockUseServiceGraph = vi.fn();
const mockReconstructIncident = vi.fn();
const mockGetIncidentGraph = vi.fn();

vi.mock("@/lib/hooks", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hooks")>("@/lib/hooks");
  return {
    ...actual,
    useCollectorHealth: () => mockUseCollectorHealth(),
    useCollectorSchema: () => ({ data: undefined, isLoading: false, error: null }),
    useTopServices: () => mockUseTopServices(),
    useTopErrors: () => mockUseTopErrors(),
    useErrorSummary: () => mockUseErrorSummary(),
    useEventsOverTime: () => mockUseEventsOverTime(),
    useQueryEvents: () => mockUseQueryEvents(),
    useInfiniteQueryEvents: () => mockUseInfiniteQueryEvents(),
    useTraceEvents: () => mockUseTraceEvents(),
    useDistinctServices: () => mockUseDistinctServices(),
    useServiceGraph: () => mockUseServiceGraph(),
  };
});

vi.mock("@/lib/api/events", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/events")>("@/lib/api/events");
  return {
    ...actual,
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
  };
});

vi.mock("@/lib/api/cortex", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/cortex")>("@/lib/api/cortex");
  return {
    ...actual,
    reconstructIncident: (...args: unknown[]) => mockReconstructIncident(...args),
    getIncidentGraph: (...args: unknown[]) => mockGetIncidentGraph(...args),
    getIncidentsList: vi.fn().mockResolvedValue({ incidents: [], total: 0 }),
  };
});

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => (
    <textarea
      aria-label="LQL Editor"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

beforeEach(() => {
  mockUseCollectorHealth.mockReturnValue({ data: undefined, isLoading: false, error: null });
  mockUseTopServices.mockReturnValue({ data: undefined, isLoading: false, isError: false, error: null });
  mockUseTopErrors.mockReturnValue({ data: undefined, isLoading: false, isError: false, error: null });
  mockUseErrorSummary.mockReturnValue({ data: undefined, isLoading: false, isError: false, error: null });
  mockUseEventsOverTime.mockReturnValue({ data: undefined, isLoading: false, isError: false, error: null });
  mockUseQueryEvents.mockReturnValue({
    data: { rows: [], duration_ms: 12 },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseInfiniteQueryEvents.mockReturnValue({
    data: { pages: [{ columns: [], rows: [], duration_ms: 12, has_more: false, truncated: false, next_cursor: "" }], pageParams: [""] },
    isLoading: false,
    isFetching: false,
    isSuccess: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  });
  mockUseTraceEvents.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  });
  mockUseDistinctServices.mockReturnValue({
    data: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseServiceGraph.mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockReconstructIncident.mockReset();
  mockGetIncidentGraph.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Async status and alert regions across pages", () => {
  it("OverviewPage exposes role=status while loading and role=alert on errors", () => {
    mockUseCollectorHealth.mockReturnValue({ data: undefined, isLoading: true, error: null });
    mockUseEventsOverTime.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Timeline failed"),
    });

    const { rerender } = render(<OverviewPage />);
    const statuses = screen.getAllByRole("status");
    expect(statuses.some((el) => el.getAttribute("aria-busy") === "true")).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Failed to load event volume");

    mockUseCollectorHealth.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Collector unreachable"),
    });
    rerender(<OverviewPage />);
    const alerts = screen.getAllByRole("alert");
    expect(alerts.some((el) => el.textContent?.includes("Cannot connect to collector"))).toBe(true);
  });

  it("ExplorePage exposes role=status for query metrics/loading and role=alert on query error", () => {
    mockUseInfiniteQueryEvents.mockReturnValue({
      data: {
        pages: [{ columns: ["event_id"], rows: [{ event_id: "1" }], duration_ms: 25, has_more: false, truncated: false, next_cursor: "" }],
        pageParams: [""],
      },
      isLoading: false,
      isFetching: false,
      isSuccess: true,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });

    const queryClient = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const statuses = screen.getAllByRole("status");
    const metricsStatus = statuses.find(
      (el) => el.textContent?.includes("25ms") && el.textContent?.includes("1 rows")
    );
    expect(metricsStatus).toBeDefined();

    mockUseInfiniteQueryEvents.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isSuccess: false,
      isError: true,
      error: new Error("Query timed out"),
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole("alert").textContent).toContain("Query timed out");
  });

  it("TracesPage exposes role=status while loading and role=alert on trace error", () => {
    mockUseTraceEvents.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_123"]}>
        <TracesPage />
      </MemoryRouter>
    );

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Reconstructing trace waterfall");

    mockUseTraceEvents.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Trace query failed"),
    });
    rerender(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_123"]}>
        <TracesPage />
      </MemoryRouter>
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Failed to fetch trace events");
    expect(alert.textContent).toContain("Trace query failed");
  });

  it("ServicesPage exposes role=status while loading and role=alert on topology error", () => {
    mockUseServiceGraph.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={["/services"]}>
        <ServicesPage />
      </MemoryRouter>
    );

    const combobox = screen.getByRole("combobox", { name: "Root service" });
    fireEvent.click(combobox);
    fireEvent.change(combobox, { target: { value: "checkout" } });
    fireEvent.keyDown(combobox, { key: "Enter" });

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Loading service topology from Cortex");

    mockUseServiceGraph.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Cortex offline"),
      refetch: vi.fn(),
    });
    rerender(
      <MemoryRouter initialEntries={["/services"]}>
        <ServicesPage />
      </MemoryRouter>
    );
    expect(screen.getByRole("alert").textContent).toContain("Service topology unavailable");
  });

  it("IncidentsPage exposes role=status while loading and role=alert on reconstruction failure", async () => {
    let rejectPromise: (err: Error) => void = () => {};
    mockReconstructIncident.mockReturnValue(
      new Promise((_, reject) => {
        rejectPromise = reject;
      })
    );
    mockGetIncidentGraph.mockReturnValue(new Promise(() => {}));

    render(
      <MemoryRouter initialEntries={["/incidents?incident_id=inc_42"]}>
        <IncidentsPage />
      </MemoryRouter>
    );

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Reconstructing incident from Cortex evidence");

    rejectPromise(new Error("Cortex 503"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Incident reconstruction unavailable");
  });
});
