// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChartSeriesDescriptor } from "@/lib/explore-schema";

const mockState = vi.hoisted(() => ({
  queryData: {
    columns: [] as string[],
    rows: [] as Record<string, unknown>[],
    duration_ms: 12,
  },
  timeSeriesProps: null as null | {
    data: Record<string, unknown>[];
    xField: string;
    series?: ChartSeriesDescriptor[];
  },
  barProps: null as null | {
    data: Record<string, unknown>[];
    xField: string;
    series?: ChartSeriesDescriptor[];
  },
  pieProps: null as null | {
    data: { name: string; value: number }[];
  },
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value }: { value: string }) => <textarea readOnly value={value} />,
}));

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
    queryLqlEvents: vi.fn(() => Promise.resolve(mockState.queryData)),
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
      isSuccess: false,
      isError: false,
      error: null,
    }),
  };
});

vi.mock("@/components/charts/TimeSeriesChart", () => ({
  TimeSeriesChart: (props: {
    data: Record<string, unknown>[];
    xField: string;
    series?: ChartSeriesDescriptor[];
  }) => {
    mockState.timeSeriesProps = props;
    return <div data-testid="mock-timeseries-chart" />;
  },
}));

vi.mock("@/components/charts/BarChart", () => ({
  BarChart: (props: {
    data: Record<string, unknown>[];
    xField: string;
    series?: ChartSeriesDescriptor[];
  }) => {
    mockState.barProps = props;
    return <div data-testid="mock-bar-chart" />;
  },
}));

vi.mock("@/components/charts/PieChart", () => ({
  PieChart: (props: { data: { name: string; value: number }[] }) => {
    mockState.pieProps = props;
    return <div data-testid="mock-pie-chart" />;
  },
}));

import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";

function seedQueryResult(data: typeof mockState.queryData) {
  mockState.queryData = data;
  const tabId = useQueryStore.getState().activeTabId;
  useQueryStore.setState((state) => ({
    tabExecution: {
      ...state.tabExecution,
      [tabId]: {
        submittedQuery: "from events",
        status: "success",
        data,
        error: null,
        lastExecutedAt: Date.now(),
        requestSeq: (state.tabExecution[tabId]?.requestSeq ?? 0) + 1,
      },
    },
  }));
}

function renderExplore() {
  seedQueryResult(mockState.queryData);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
}

beforeEach(() => {
  cleanup();
  mockState.timeSeriesProps = null;
  mockState.barProps = null;
  mockState.pieProps = null;
  useQueryStore.setState({
    tabs: [
      {
        id: "tab-1",
        title: "Query 1",
        query: "from events",
        activeView: "table",
        isVisualMode: false,
      },
    ],
    activeTabId: "tab-1",
    tabExecution: {},
    tabVisualState: {},
  });
});

describe("Explore page schema gating and interactive chart selectors", () => {
  it("disables Time Series, Bar, and Pie on raw events while keeping Table and JSON enabled", () => {
    mockState.queryData = {
      columns: ["event_id", "timestamp", "service", "level", "event", "duration_ms"],
      rows: [
        {
          event_id: "e1",
          timestamp: "2026-12-11T14:00:00Z",
          service: "api",
          level: "info",
          event: "http.request",
          duration_ms: 42,
        },
      ],
      duration_ms: 10,
    };

    renderExplore();

    expect((screen.getByRole("button", { name: "Table" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getAllByRole("button", { name: "JSON" })[0] as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Time Series" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Bar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Pie" }) as HTMLButtonElement).disabled).toBe(true);

    const tooltips = screen.getAllByRole("tooltip");
    expect(tooltips.length).toBeGreaterThanOrEqual(3);
  });

  it("plots latency-timeseries with 3 labeled lines and interactive metric toggles", async () => {
    mockState.queryData = {
      columns: ["bin", "p50_duration_ms", "p95_duration_ms", "p99_duration_ms"],
      rows: [
        { bin: "14:00", p50_duration_ms: 92, p95_duration_ms: 210, p99_duration_ms: 315 },
        { bin: "14:05", p50_duration_ms: 105, p95_duration_ms: 240, p99_duration_ms: 360 },
      ],
      duration_ms: 18,
    };

    renderExplore();

    expect((screen.getByRole("button", { name: "Bar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Pie" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Time Series" }));
    expect(await screen.findByTestId("mock-timeseries-chart")).toBeTruthy();
    expect(mockState.timeSeriesProps?.xField).toBe("bin");
    expect(mockState.timeSeriesProps?.series?.map((s) => s.key)).toEqual([
      "p50_duration_ms",
      "p95_duration_ms",
      "p99_duration_ms",
    ]);

    // Toggle off p99_duration_ms from the inline toolbar
    fireEvent.click(screen.getByRole("button", { name: "p99_duration_ms" }));
    expect(mockState.timeSeriesProps?.series?.map((s) => s.key)).toEqual([
      "p50_duration_ms",
      "p95_duration_ms",
    ]);
  });

  it("pivots http-status-breakdown into one series per status_code", async () => {
    mockState.queryData = {
      columns: ["status_code", "bin", "event_count"],
      rows: [
        { status_code: 200, bin: "14:00", event_count: 100 },
        { status_code: 404, bin: "14:00", event_count: 5 },
        { status_code: 500, bin: "14:00", event_count: 0 },
      ],
      duration_ms: 14,
    };

    renderExplore();
    fireEvent.click(screen.getByRole("button", { name: "Time Series" }));
    expect(await screen.findByTestId("mock-timeseries-chart")).toBeTruthy();

    expect(mockState.timeSeriesProps?.series?.map((s) => s.key)).toEqual(["200", "404", "500"]);
    expect(mockState.timeSeriesProps?.data).toEqual([
      { bin: "14:00", "200": 100, "404": 5, "500": 0 },
    ]);
  });

  it("enables Bar and Pie for slow-endpoints and lets users switch metrics from the toolbar", async () => {
    mockState.queryData = {
      columns: ["route", "event_count", "p50_duration_ms", "p95_duration_ms", "p99_duration_ms"],
      rows: [
        { route: "/checkout", event_count: 120, p50_duration_ms: 45, p95_duration_ms: 190, p99_duration_ms: 420 },
        { route: "/search", event_count: 340, p50_duration_ms: 20, p95_duration_ms: 85, p99_duration_ms: 150 },
      ],
      duration_ms: 16,
    };

    renderExplore();
    fireEvent.click(screen.getByRole("button", { name: "Bar" }));
    expect(await screen.findByTestId("mock-bar-chart")).toBeTruthy();

    expect(mockState.barProps?.xField).toBe("route");
    expect(mockState.barProps?.series?.map((s) => s.key)).toEqual(["event_count"]);

    // Add p95_duration_ms and toggle off event_count
    fireEvent.click(screen.getByRole("button", { name: "p95_duration_ms" }));
    fireEvent.click(screen.getByRole("button", { name: "event_count" }));
    expect(mockState.barProps?.series?.map((s) => s.key)).toEqual(["p95_duration_ms"]);
  });

  it("falls back to Table automatically when a new result invalidates the active chart view", async () => {
    mockState.queryData = {
      columns: ["bin", "p50_duration_ms"],
      rows: [{ bin: "14:00", p50_duration_ms: 42 }],
      duration_ms: 9,
    };

    const { rerender, queryClient } = renderExplore();
    fireEvent.click(screen.getByRole("button", { name: "Time Series" }));
    expect(await screen.findByTestId("mock-timeseries-chart")).toBeTruthy();

    // Update query result to raw events
    act(() => {
      seedQueryResult({
        columns: ["event_id", "timestamp", "service", "level", "event"],
        rows: [{ event_id: "e1", timestamp: "14:00", service: "api", level: "info", event: "req" }],
        duration_ms: 8,
      });
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.queryByTestId("mock-timeseries-chart")).toBeNull();
    expect(screen.getByRole("button", { name: "Table" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("caps high-cardinality series at 10 and displays an overflow notice", async () => {
    mockState.queryData = {
      columns: ["bin", "trace_id", "event_count"],
      rows: Array.from({ length: 15 }, (_, idx) => ({
        bin: "14:00",
        trace_id: `tr-${idx + 1}`,
        event_count: idx + 1,
      })),
      duration_ms: 15,
    };

    renderExplore();
    fireEvent.click(screen.getByRole("button", { name: "Time Series" }));
    expect(await screen.findByTestId("mock-timeseries-chart")).toBeTruthy();

    expect(mockState.timeSeriesProps?.series).toHaveLength(10);
    expect(screen.getByTestId("series-overflow-notice").textContent).toContain(
      "Showing top 10 of 15 series"
    );
  });
});
