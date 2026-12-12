import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  Area,
  AreaChart as RechartsAreaChart,
  CartesianGrid,
  Line,
  LineChart as RechartsLineChart,
  Tooltip,
} from "recharts";
import { TimeSeriesPanel } from "@/components/panels/TimeSeriesPanel";
import { TimeSeriesChart, type TimeSeriesChartProps } from "@/components/charts/TimeSeriesChart";
import { LozaLineChart } from "@/components/charts/loza-line-chart";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

type Element = ReactElement<Record<string, unknown>>;

function renderTimeSeriesChart(props: TimeSeriesChartProps): Element {
  const inner = (TimeSeriesChart as unknown as { type: (p: TimeSeriesChartProps) => Element }).type;
  return inner(props);
}

/** Collect every React element in a rendered tree that matches `type`. */
function findByType(tree: ReactNode, type: unknown): Element[] {
  const found: Element[] = [];
  const visit = (node: ReactNode): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const element = node as Element;
    if (element.type === type) found.push(element);
    const props = element.props as Record<string, unknown> | undefined;
    if (props && "children" in props) visit(props.children as ReactNode);
  };
  visit(tree);
  return found;
}

const baseProps = {
  data: [{ timestamp: "t1", value: 1 }],
  xField: "timestamp",
  yField: "value",
};

describe("line chart consolidation", () => {
  it("LozaLineChart delegates to the shared TimeSeriesChart implementation", () => {
    const rendered = LozaLineChart(baseProps) as Element;

    // Before the fix LozaLineChart returned its own <div>/<RechartsLineChart>
    // tree. After consolidation it renders the shared component directly.
    expect(rendered.type).toBe(TimeSeriesChart);
    expect(rendered.props).toMatchObject({
      ...baseProps,
      gridVertical: false,
      tooltipCursor: { stroke: "var(--border)" },
    });
  });

  it("TimeSeriesChart is the single implementation with configurable grid/cursor", () => {
    const rendered = renderTimeSeriesChart(baseProps);

    const grids = findByType(rendered, CartesianGrid);
    const tooltips = findByType(rendered, Tooltip);
    expect(grids).toHaveLength(1);
    expect(tooltips).toHaveLength(1);

    // Defaults preserve the original TimeSeriesChart rendering.
    expect(grids[0].props.vertical).toBe(true);
    expect(tooltips[0].props.cursor).toBeUndefined();
    expect(findByType(rendered, RechartsLineChart)).toHaveLength(1);
    expect(findByType(rendered, Line)).toHaveLength(1);

    // Callers can override the previously hard-coded differences.
    const overridden = renderTimeSeriesChart({
      ...baseProps,
      gridVertical: false,
      tooltipCursor: { stroke: "var(--border)" },
    });
    expect(findByType(overridden, CartesianGrid)[0].props.vertical).toBe(false);
    expect(findByType(overridden, Tooltip)[0].props.cursor).toEqual({
      stroke: "var(--border)",
    });
  });

  it("passes a persisted area choice through TimeSeriesPanel to the Area renderer", () => {
    const panel: Panel = {
      id: "area-panel",
      title: "Area panel",
      type: "timeseries",
      query: "from events",
      position: { x: 0, y: 0, w: 6, h: 4 },
      visualization: { chartType: "area", color: "#10b981" },
    };
    const wrapper = TimeSeriesPanel({ panel }) as Element;
    const renderContent = wrapper.props.children as (
      data: QueryResult | undefined,
      isLoading: boolean,
      error: Error | null
    ) => ReactNode;
    const panelContent = renderContent(
      { columns: ["bin", "event_count"], rows: [{ bin: "t1", event_count: 3 }] },
      false,
      null
    );
    const chartElement = findByType(panelContent, TimeSeriesChart)[0];
    expect(chartElement.props.chartType).toBe("area");

    const chartTree = renderTimeSeriesChart(
      chartElement.props as unknown as TimeSeriesChartProps
    );
    expect(findByType(chartTree, RechartsAreaChart)).toHaveLength(1);
    expect(findByType(chartTree, Area)[0].props).toMatchObject({
      dataKey: "value",
      fill: "#10b981",
    });
    expect(findByType(chartTree, RechartsLineChart)).toHaveLength(0);
    expect(findByType(chartTree, Line)).toHaveLength(0);
  });

  it("uses the configured measure and falls back only when it is missing or invalid", () => {
    const panel: Panel = {
      id: "configured-series",
      title: "Configured latency",
      type: "timeseries",
      query: "from events | take 4",
      position: { x: 0, y: 0, w: 6, h: 4 },
      visualization: { yField: "p95_duration_ms" },
    };
    const wrapper = TimeSeriesPanel({ panel }) as Element;
    const renderContent = wrapper.props.children as (
      data: QueryResult | undefined,
      isLoading: boolean,
      error: Error | null,
    ) => ReactNode;
    const panelContent = renderContent(
      {
        columns: ["bin", "event_count", "p95_duration_ms"],
        rows: [
          { bin: "t1", event_count: 3, p95_duration_ms: 250 },
          { bin: "t2", event_count: 3, p95_duration_ms: 0 },
          { bin: "t3", event_count: 3, p95_duration_ms: "invalid" },
          { bin: "t4", event_count: 0 },
        ],
      },
      false,
      null,
    );
    const chartElement = findByType(panelContent, TimeSeriesChart)[0];

    expect(chartElement.props.data).toEqual([
      { timestamp: "t1", value: 250, service: "series" },
      { timestamp: "t2", value: 0, service: "series" },
      { timestamp: "t3", value: 3, service: "series" },
      { timestamp: "t4", value: 0, service: "series" },
    ]);
  });

  it("keeps the finite fallback order when no measure is configured", () => {
    const panel: Panel = {
      id: "default-series",
      title: "Default series",
      type: "timeseries",
      query: "from events | take 2",
      position: { x: 0, y: 0, w: 6, h: 4 },
    };
    const wrapper = TimeSeriesPanel({ panel }) as Element;
    const renderContent = wrapper.props.children as (
      data: QueryResult | undefined,
      isLoading: boolean,
      error: Error | null,
    ) => ReactNode;
    const panelContent = renderContent(
      {
        columns: ["bin", "event_count", "value", "p95_duration_ms"],
        rows: [
          { bin: "t1", event_count: "invalid", p95_duration_ms: 250 },
          { bin: "t2", value: 6, p95_duration_ms: 250 },
        ],
      },
      false,
      null,
    );
    const chartElement = findByType(panelContent, TimeSeriesChart)[0];

    expect(chartElement.props.data).toEqual([
      { timestamp: "t1", value: 250, service: "series" },
      { timestamp: "t2", value: 250, service: "series" },
    ]);
  });
});
