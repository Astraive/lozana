// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, Panel } from "@/types/dashboard";

const mockState = vi.hoisted(() => ({
  queriedStrings: [] as string[],
  heatmapRows: [] as Record<string, unknown>[],
  recordedRechartsProps: {
    line: [] as Array<Record<string, unknown>>,
    area: [] as Array<Record<string, unknown>>,
    bar: [] as Array<Record<string, unknown>>,
    pie: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: (query: string) => {
    mockState.queriedStrings.push(query);
    return {
      data: { rows: mockState.heatmapRows, columns: ["x", "y", "value"] },
      isLoading: false,
      isFetching: false,
      error: null,
    };
  },
  useCollectorHealth: () => ({
    data: {
      status: "ok",
      version: "1.0.0",
      events_ingested: 100,
      events_accepted: 95,
      events_rejected: 5,
      dlq_size: 0,
      sinks: [],
    },
    isLoading: false,
    error: null,
  }),
  useTopServices: () => ({
    data: { rows: [{ service: "api", event_count: 42 }] },
    isLoading: false,
    isError: false,
    error: null,
  }),
  useTopErrors: () => ({
    data: { rows: [{ "error.type": "TimeoutError", event_count: 5 }] },
    isLoading: false,
    isError: false,
    error: null,
  }),
  useErrorSummary: () => ({
    data: { rows: [{ event_count: 5 }] },
    isLoading: false,
    isError: false,
    error: null,
  }),
  useEventsOverTime: () => ({
    data: { rows: [{ bin: "10:00", event_count: 10 }] },
    isLoading: false,
    isError: false,
    error: null,
  }),
}));

vi.mock("recharts", () => {
  const passthrough = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    ResponsiveContainer: passthrough,
    LineChart: passthrough,
    AreaChart: passthrough,
    BarChart: passthrough,
    PieChart: passthrough,
    Line: (props: Record<string, unknown>) => {
      mockState.recordedRechartsProps.line.push(props);
      return null;
    },
    Area: (props: Record<string, unknown>) => {
      mockState.recordedRechartsProps.area.push(props);
      return null;
    },
    Bar: (props: Record<string, unknown>) => {
      mockState.recordedRechartsProps.bar.push(props);
      return null;
    },
    Pie: (props: Record<string, unknown>) => {
      mockState.recordedRechartsProps.pie.push(props);
      return <div>{props.children as React.ReactNode}</div>;
    },
    Cell: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
    Legend: () => null,
  };
});

import { useDashboardStore } from "@/stores/dashboard.store";
import { DashboardGrid } from "@/components/dashboard/DashboardGrid";
import { HeatmapPanel } from "@/components/panels/HeatmapPanel";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import OverviewPage from "@/pages/overview";

const initialStoreState = useDashboardStore.getState();

beforeEach(() => {
  mockState.queriedStrings = [];
  mockState.heatmapRows = [];
  mockState.recordedRechartsProps.line = [];
  mockState.recordedRechartsProps.area = [];
  mockState.recordedRechartsProps.bar = [];
  mockState.recordedRechartsProps.pie = [];
});

afterEach(() => {
  cleanup();
  useDashboardStore.setState(initialStoreState, true);
});

describe("scoped dashboard store subscriptions", () => {
  it("re-queries only panels whose query references the changed variable", () => {
    const variablePanel: Panel = {
      id: "panel-with-var",
      title: "Service Events",
      type: "stat",
      query: 'from events | where service = "$service" | count()',
      position: { x: 0, y: 0, w: 6, h: 3 },
    };
    const staticPanel: Panel = {
      id: "panel-static",
      title: "Static Events",
      type: "stat",
      query: "from events | count()",
      position: { x: 6, y: 0, w: 6, h: 3 },
    };
    const dashboard: Dashboard = {
      id: "scoped-test-dash",
      title: "Scoped Test",
      description: "",
      tags: [],
      timeRange: "1h",
      variables: [
        {
          id: "var-service",
          name: "service",
          label: "Service",
          type: "custom",
          options: ["checkout", "billing"],
          defaultValue: "all",
          includeAll: true,
        },
        {
          id: "var-environment",
          name: "environment",
          label: "Environment",
          type: "custom",
          options: ["prod", "staging"],
          defaultValue: "prod",
          includeAll: false,
        },
      ],
      panels: [variablePanel, staticPanel],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    useDashboardStore.setState({
      dashboards: [dashboard],
      activeDashboardId: dashboard.id,
      variableValues: { service: "all", environment: "prod" },
    });

    render(<DashboardGrid dashboard={dashboard} />);

    expect(mockState.queriedStrings).toEqual([
      "from events | where timestamp >= ago(1h) | where 1=1 | count()",
      "from events | where timestamp >= ago(1h) | count()",
    ]);

    mockState.queriedStrings = [];

    // Updating `service` should ONLY re-render and re-query the panel using $service.
    act(() => {
      useDashboardStore.getState().setVariableValue("service", "checkout");
    });

    expect(mockState.queriedStrings).toEqual([
      'from events | where timestamp >= ago(1h) | where service = "checkout" | count()',
    ]);

    mockState.queriedStrings = [];

    // Updating an unrelated variable (`environment`) should not re-render either panel.
    act(() => {
      useDashboardStore.getState().setVariableValue("environment", "staging");
    });

    expect(mockState.queriedStrings).toEqual([]);
  });
});

describe("HeatmapPanel axis cap and truncation", () => {
  it("caps rendered axes at 50, shows truncation note, and omits transition-all", () => {
    mockState.heatmapRows = Array.from({ length: 60 }, (_, i) => ({
      x: `t-${i}`,
      y: `b-${i}`,
      value: i + 1,
    }));

    const panel: Panel = {
      id: "heatmap-1",
      title: "Latency Heatmap",
      type: "heatmap",
      query: "from events",
      position: { x: 0, y: 0, w: 12, h: 6 },
    };

    const { container } = render(<HeatmapPanel panel={panel} />);
    const html = container.innerHTML;

    expect(html).toContain('title="b-0 at t-0: 1"');
    expect(html).toContain('title="b-49 at t-49: 50"');
    expect(html).not.toContain('title="b-50 at t-50: 51"');
    expect(html).toContain(
      "Showing 50 of 60 X labels and 50 of 60 Y labels (capped at 50 per axis)."
    );
    expect(html).not.toContain("min-w-4 rounded-sm transition-all");
  });
});

describe("Recharts animation disabling", () => {
  it("sets isAnimationActive={false} across shared chart wrappers and OverviewPage", () => {
    renderToStaticMarkup(
      <TimeSeriesChart data={[{ x: "a", y: 1 }]} xField="x" yField="y" chartType="line" />
    );
    renderToStaticMarkup(
      <TimeSeriesChart data={[{ x: "a", y: 1 }]} xField="x" yField="y" chartType="area" />
    );
    renderToStaticMarkup(
      <BarChart data={[{ x: "a", y: 1 }]} xField="x" yField="y" />
    );
    renderToStaticMarkup(
      <PieChart data={[{ name: "a", value: 1 }]} />
    );
    render(<OverviewPage />);

    expect(mockState.recordedRechartsProps.line.length).toBeGreaterThanOrEqual(2);
    expect(mockState.recordedRechartsProps.area.length).toBeGreaterThanOrEqual(1);
    expect(mockState.recordedRechartsProps.bar.length).toBeGreaterThanOrEqual(3);
    expect(mockState.recordedRechartsProps.pie.length).toBeGreaterThanOrEqual(1);

    for (const props of mockState.recordedRechartsProps.line) {
      expect(props.isAnimationActive).toBe(false);
    }
    for (const props of mockState.recordedRechartsProps.area) {
      expect(props.isAnimationActive).toBe(false);
    }
    for (const props of mockState.recordedRechartsProps.bar) {
      expect(props.isAnimationActive).toBe(false);
    }
    for (const props of mockState.recordedRechartsProps.pie) {
      expect(props.isAnimationActive).toBe(false);
    }
  });
});
