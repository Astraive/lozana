// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";

const { MOCK_QUERY_RESULT, MOCK_INFINITE_QUERY_RESULT } = vi.hoisted(() => {
  const queryResult = {
    isLoading: false,
    isFetching: false,
    isSuccess: true,
    isError: false,
    error: null,
    data: {
      columns: ["timestamp", "service", "event_count"],
      rows: [{ timestamp: "2026-01-01T00:00:00Z", service: "api", event_count: 10 }],
      duration_ms: 4,
    },
  };
  return {
    MOCK_QUERY_RESULT: queryResult,
    MOCK_INFINITE_QUERY_RESULT: {
      ...queryResult,
      isFetchingNextPage: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      data: {
        pages: [{ ...queryResult.data, has_more: false, truncated: false }],
        pageParams: [undefined],
      },
    },
  };
});

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: {
      status: "ok",
      version: "0.3.1",
      events_ingested: 1200,
      events_accepted: 1180,
      events_rejected: 20,
      events_quarantined: 2,
      dlq_size: 0,
      sinks: [
        { name: "duckdb-primary", status: "healthy", events_written: 1180, errors: 0 },
      ],
    },
  }),
  useTopServices: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: [{ service: "api", event_count: 500 }] },
  }),
  useTopErrors: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: [{ "error.type": "TimeoutError", event_count: 12 }] },
  }),
  useErrorSummary: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: [{ total_events: 1000, error_events: 12 }] },
  }),
  useEventsOverTime: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: [{ bin: "2026-01-01T00:00:00Z", event_count: 100 }] },
  }),
  useCollectorSchema: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: undefined,
  }),
  useQueryEvents: () => MOCK_QUERY_RESULT,
  useInfiniteQueryEvents: () => MOCK_INFINITE_QUERY_RESULT,
  useTraceEvents: (traceId: string) => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: traceId === "empty-trace" ? [] : [] },
  }),
  useErrorEvents: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: {
      rows: [
        {
          event_id: "evt-1",
          service: "api",
          error_type: "TimeoutError",
          error_code: "ERR_504",
          error_message: "Upstream timed out",
          timestamp: "2026-01-01T00:00:00Z",
        },
      ],
    },
  }),
  useErrorGroups: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: {
      rows: [
        {
          service: "api",
          "error.type": "TimeoutError",
          "error.code": "ERR_504",
          event_count: 12,
          first_seen: "2026-01-01T00:00:00Z",
          last_seen: "2026-01-01T01:00:00Z",
          sample_message: "Upstream timed out",
        },
      ],
    },
  }),
  useErrorOccurrences: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { rows: [] },
  }),
  useDistinctServices: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: ["api", "payments"],
  }),
  useDistinctEnvironments: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: ["production", "staging"],
  }),
  useIncidentsList: () => ({
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    data: { incidents: [] },
  }),
  useServiceGraph: (root: string) => ({
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    data: root
      ? {
          nodes: [
            {
              id: "api",
              name: "api",
              health: "healthy",
              request_rate: 120,
              p95_latency_ms: 42,
              error_rate: 0.2,
              event_count: 1500,
            },
          ],
          edges: [],
        }
      : undefined,
  }),
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: vi.fn().mockResolvedValue([
    { name: "primary", backend: "duckdb", health: "healthy", primary: true },
  ]),
  testDatabaseConnection: vi.fn().mockResolvedValue({ healthy: true, duration_ms: 5 }),
  queryLqlEvents: vi.fn().mockResolvedValue(MOCK_QUERY_RESULT.data),
  buildTraceSearchQuery: vi.fn(() => "from events | where is_not_null(trace_id) | take 25"),
}));

const { reconstructIncidentMock, getIncidentGraphMock } = vi.hoisted(() => ({
  reconstructIncidentMock: vi.fn(),
  getIncidentGraphMock: vi.fn(),
}));

vi.mock("@/lib/api/cortex", () => ({
  reconstructIncident: reconstructIncidentMock,
  getIncidentGraph: getIncidentGraphMock,
  getIncidentsList: vi.fn().mockResolvedValue({ incidents: [], total: 0 }),
  submitRemediationFeedback: vi.fn().mockResolvedValue({}),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => (
    <textarea aria-label="LQL editor" value={value} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

vi.mock("recharts", () => {
  const Container = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const Empty = () => null;
  return {
    ResponsiveContainer: Container,
    LineChart: Container,
    AreaChart: Container,
    BarChart: Container,
    PieChart: Container,
    Line: Empty,
    Area: Empty,
    Bar: Empty,
    Pie: Container,
    Cell: Empty,
    XAxis: Empty,
    YAxis: Empty,
    CartesianGrid: Empty,
    Tooltip: Empty,
    Legend: Empty,
    ReferenceLine: Empty,
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/components/layout/theme-provider", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { RouteTitleSync } from "@/app/app";
import { ROUTE_TITLES, resolveRouteTitle, useDocumentTitle } from "@/lib/document-title";
import { CardTitle } from "@/components/ui/card";
import { useDashboardStore } from "@/stores/dashboard.store";
import { EMPTY_TAB_RUNTIME, useQueryStore } from "@/stores/query.store";
import OverviewPage from "@/pages/overview";
import ExplorePage from "@/pages/explore";
import TracesPage from "@/pages/traces";
import ErrorsPage from "@/pages/errors";
import ServicesPage from "@/pages/services";
import DashboardsPage from "@/pages/dashboards";
import QueriesPage from "@/pages/queries";
import AlertsPage from "@/pages/alerts";
import CollectorPage from "@/pages/collector";
import IncidentsPage from "@/pages/incidents";
import SettingsPage from "@/pages/settings";
import NotFoundPage from "@/pages/not-found";

const initialDashboardState = useDashboardStore.getState();

function getHeadingLevels(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el) =>
    Number(el.tagName.slice(1)),
  );
}

function assertValidHeadingOutline(container: HTMLElement) {
  const levels = getHeadingLevels(container);
  const h1Count = levels.filter((level) => level === 1).length;
  expect(h1Count).toBe(1);
  expect(levels[0]).toBe(1);

  for (let i = 1; i < levels.length; i++) {
    const prev = levels[i - 1]!;
    const curr = levels[i]!;
    expect(curr, `Skipped heading level from h${prev} to h${curr} in [${levels.join(", ")}]`).toBeLessThanOrEqual(
      prev + 1,
    );
  }
}

beforeEach(() => {
  document.title = "Lozana — Observability for Loza";
  reconstructIncidentMock.mockReset();
  getIncidentGraphMock.mockReset();
});

afterEach(() => {
  cleanup();
  useDashboardStore.setState(initialDashboardState, true);
  vi.clearAllMocks();
});

describe("RouteTitleSync across all 12 routes", () => {
  const allRoutes: Array<{ path: string; expectedTitle: string }> = [
    { path: "/settings", expectedTitle: "Settings - Lozana" },
    { path: "/", expectedTitle: "Overview - Lozana" },
    { path: "/explore", expectedTitle: "Explore - Lozana" },
    { path: "/traces", expectedTitle: "Traces - Lozana" },
    { path: "/errors", expectedTitle: "Errors - Lozana" },
    { path: "/services", expectedTitle: "Services - Lozana" },
    { path: "/dashboards", expectedTitle: "Dashboards - Lozana" },
    { path: "/queries", expectedTitle: "Saved Queries - Lozana" },
    { path: "/alerts", expectedTitle: "Alerts - Lozana" },
    { path: "/collector", expectedTitle: "Collector & Live Tail - Lozana" },
    { path: "/incidents", expectedTitle: "Incidents - Lozana" },
    { path: "/unknown/path", expectedTitle: "Page Not Found - Lozana" },
  ];

  it("maps every route to a unique <Page Name> - Lozana document.title", () => {
    expect(ROUTE_TITLES).toHaveLength(11);
    const titles = allRoutes.map((route) => resolveRouteTitle(route.path));
    expect(new Set(titles).size).toBe(12);

    for (const { path, expectedTitle } of allRoutes) {
      expect(resolveRouteTitle(path)).toBe(expectedTitle);
    }
  });

  it("updates document.title on every route navigation", () => {
    let goTo: (path: string) => void = () => {};
    function Navigator() {
      const navigate = useNavigate();
      goTo = (path: string) => navigate(path);
      return null;
    }

    render(
      <MemoryRouter initialEntries={["/"]}>
        <RouteTitleSync />
        <Navigator />
      </MemoryRouter>,
    );

    expect(document.title).toBe("Overview - Lozana");

    for (const { path, expectedTitle } of allRoutes) {
      act(() => {
        goTo(path);
      });
      expect(document.title).toBe(expectedTitle);
    }
  });
});

describe("useDocumentTitle hook", () => {
  function DynamicView({ title, fallback }: { title?: string | null; fallback?: string }) {
    useDocumentTitle(title, fallback);
    return <div>dynamic</div>;
  }

  it("sets dynamic document.title and restores base route title on clear and unmount", () => {
    document.title = "Traces - Lozana";
    const { rerender, unmount } = render(
      <DynamicView title="Trace tr_8f9a2e1b3 - Traces" fallback="Traces" />,
    );
    expect(document.title).toBe("Trace tr_8f9a2e1b3 - Traces - Lozana");

    rerender(<DynamicView title={undefined} fallback="Traces" />);
    expect(document.title).toBe("Traces - Lozana");

    rerender(<DynamicView title="Trace tr_abcdef123 - Traces" fallback="Traces" />);
    expect(document.title).toBe("Trace tr_abcdef123 - Traces - Lozana");

    unmount();
    expect(document.title).toBe("Traces - Lozana");
  });
});

describe("CardTitle polymorphism", () => {
  it("defaults to h3, supports h2-h6 via as prop, and forwards refs and attributes", () => {
    const ref = React.createRef<HTMLHeadingElement>();
    const { container, rerender } = render(
      <CardTitle ref={ref} id="card-heading" data-testid="title">
        Default Title
      </CardTitle>,
    );

    expect(container.querySelector("h3")?.textContent).toBe("Default Title");
    expect(ref.current?.tagName).toBe("H3");
    expect(ref.current?.id).toBe("card-heading");

    for (const level of ["h2", "h3", "h4", "h5", "h6"] as const) {
      rerender(
        <CardTitle as={level} ref={ref} className="custom-class">
          Heading {level}
        </CardTitle>,
      );
      expect(ref.current?.tagName).toBe(level.toUpperCase());
      expect(ref.current?.className).toContain("custom-class");
      expect(ref.current?.className).toContain("text-sm font-semibold");
    }
  });
});

describe("Page heading outlines and dynamic titles", () => {
  it("OverviewPage exposes one h1 and sequential h2 card headings", () => {
    const { container } = render(<OverviewPage />);
    assertValidHeadingOutline(container);
    expect(container.querySelectorAll("h2").length).toBeGreaterThanOrEqual(4);
  });

  it("SettingsPage exposes one h1 and sequential h2 section cards", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/settings"]}>
        <SettingsPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      // Onboarding banner h2 (when unauthenticated) + 6 top-level section card h2s.
      expect(container.querySelectorAll("h2")).toHaveLength(7);
    });
    assertValidHeadingOutline(container);
  });

  it("CollectorPage exposes one h1 and sequential h2 cards on health tab", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/collector"]}>
        <CollectorPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(container);

    fireEvent.click(screen.getByRole("button", { name: /Pipeline & Sinks/i }));
    await waitFor(() => {
      expect(container.querySelectorAll("h2")).toHaveLength(2);
    });
    assertValidHeadingOutline(container);
  });

  it("ExplorePage exposes sr-only h1 and h2 chart/builder headings", async () => {
    const activeTabId = useQueryStore.getState().activeTabId;
    useQueryStore.setState({
      tabRuntimes: {
        [activeTabId]: {
          ...EMPTY_TAB_RUNTIME,
          submittedQuery: "from events | take 100",
          columns: MOCK_QUERY_RESULT.data.columns,
          rows: MOCK_QUERY_RESULT.data.rows,
          durationMs: MOCK_QUERY_RESULT.data.duration_ms,
        },
      },
    });
    const queryClient = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const h1 = container.querySelector("h1");
    expect(h1?.textContent).toBe("Explore");
    expect(h1?.className).toContain("sr-only");
    assertValidHeadingOutline(container);

    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Time Series" }) as HTMLButtonElement).disabled).toBe(false);
    });

    for (const label of ["Time Series", "Bar", "Pie"]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(
        () => {
          expect(container.querySelector("h2")).not.toBeNull();
        },
        { timeout: 5000 },
      );
      assertValidHeadingOutline(container);
    }

    fireEvent.click(screen.getByRole("button", { name: /Visual Builder/i }));
    assertValidHeadingOutline(container);
  });

  it("DashboardsPage exposes sr-only h1, updates document.title, and has valid outlines in populated and empty states", () => {
    const { container, rerender } = render(<DashboardsPage />);
    const active = useDashboardStore.getState().getActiveDashboard()!;
    expect(container.querySelector("h1")?.textContent).toBe(active.title);
    expect(container.querySelector("h1")?.className).toContain("sr-only");
    expect(document.title).toBe(`${active.title} - Dashboards - Lozana`);
    assertValidHeadingOutline(container);

    // Empty dashboard state
    useDashboardStore.setState({
      dashboards: [{ ...active, id: "empty-dash", title: "Empty Board", panels: [] }],
      activeDashboardId: "empty-dash",
    });
    rerender(<DashboardsPage />);
    expect(container.querySelector("h1")?.textContent).toBe("Empty Board");
    expect(document.title).toBe("Empty Board - Dashboards - Lozana");
    expect(container.querySelector("h2")?.textContent).toBe("No panels in this dashboard");
    assertValidHeadingOutline(container);
  });

  it("IncidentsPage keeps a single h1 when IncidentWorkbench is open and updates document.title", async () => {
    reconstructIncidentMock.mockResolvedValue({
      incident_id: "inc-42",
      title: "Database Connection Pool Exhausted",
      severity: "critical",
      root_cause_service: "orders-api",
      confidence: 0.94,
      started_at: "2026-01-01T00:00:00Z",
      root_cause_summary: "Pool saturated under retry storm",
      summary: "Orders API exhausted database connections.",
      causal_chain: [
        {
          id: "step-1",
          service: "orders-api",
          timestamp: "2026-01-01T00:00:00Z",
          description: "Connection acquire timed out",
          is_root_cause: true,
        },
      ],
      symptoms: ["Elevated 503 responses"],
      remediations: [
        {
          id: "rem-1",
          action: "Increase pool size",
          urgency: "immediate",
          description: "Raise max_connections to 200",
        },
      ],
      similar_incidents: [
        {
          id: "hist-1",
          title: "Prior pool exhaustion",
          similarity: 0.88,
          resolution_summary: "Scaled DB replicas",
          resolved_at: "2025-12-01T00:00:00Z",
        },
      ],
    });
    getIncidentGraphMock.mockResolvedValue({
      nodes: [{ id: "n1", service: "orders-api", label: "Pool timeout", is_culprit: true }],
      edges: [],
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/incidents?incident_id=inc-42"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Database Connection Pool Exhausted")).toBeTruthy();
      expect(document.title).toBe("Database Connection Pool Exhausted - Incidents - Lozana");
    });

    assertValidHeadingOutline(container);
    expect(container.querySelector("h1")?.textContent).toBe("Cortex Autonomous RCA");
    expect(container.querySelector("h2")?.textContent).toBe("Database Connection Pool Exhausted");
    expect(container.querySelectorAll("h3").length).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll("h4").length).toBe(2);
  });

  it("ErrorsPage, ServicesPage, TracesPage, AlertsPage, QueriesPage, and NotFoundPage have valid heading outlines", () => {
    // Errors
    const errorsRender = render(
      <MemoryRouter>
        <ErrorsPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(errorsRender.container);
    cleanup();

    // Services (topology + grid)
    const servicesRender = render(
      <MemoryRouter>
        <ServicesPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(servicesRender.container);
    fireEvent.click(screen.getByRole("combobox", { name: "Root service" }));
    fireEvent.click(screen.getByRole("option", { name: /api/i }));
    assertValidHeadingOutline(servicesRender.container);
    fireEvent.click(screen.getByRole("button", { name: /Service Cards/i }));
    assertValidHeadingOutline(servicesRender.container);
    cleanup();

    // Traces (empty + no-spans + dynamic title)
    const tracesEmpty = render(
      <MemoryRouter initialEntries={["/traces"]}>
        <TracesPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(tracesEmpty.container);
    expect(document.title).toBe("Traces - Lozana");
    cleanup();

    const tracesNoSpans = render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_8f9a2e1b3c4d5e6f"]}>
        <TracesPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(tracesNoSpans.container);
    expect(document.title).toBe("Trace tr_8f9a2e1b3 - Traces - Lozana");
    cleanup();

    // Alerts
    const alertsRender = render(
      <MemoryRouter initialEntries={["/alerts"]}>
        <AlertsPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(alertsRender.container);
    cleanup();

    // Queries
    const queriesRender = render(
      <MemoryRouter>
        <QueriesPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(queriesRender.container);
    cleanup();

    // NotFound
    const notFoundRender = render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    assertValidHeadingOutline(notFoundRender.container);
  });
});
