import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chartState = vi.hoisted(() => ({
  errorRows: [] as Array<Record<string, unknown>>,
  barChartData: [] as unknown[],
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    data: {
      status: "ok",
      version: "0.3.1",
      events_ingested: 10,
      events_accepted: 10,
      events_rejected: 0,
      dlq_size: 0,
    },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useTopServices: () => ({ data: { rows: [] }, error: null, isLoading: false, isError: false }),
  useTopErrors: () => ({
    data: { rows: chartState.errorRows },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useEventsOverTime: () => ({ data: { rows: [] }, error: null, isLoading: false, isError: false }),
}));

vi.mock("recharts", () => {
  const passthrough = ({ children }: { children?: ReactNode }) => children as never;
  return {
    ResponsiveContainer: passthrough,
    BarChart: ({ data, children }: { data: unknown; children?: ReactNode }) => {
      chartState.barChartData.push(data);
      return children as never;
    },
    Bar: () => null,
    LineChart: passthrough,
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
  };
});

import OverviewPage from "@/pages/overview";

beforeEach(() => {
  chartState.errorRows.length = 0;
  chartState.barChartData.length = 0;
});

describe("Overview top-error chart data", () => {
  it("preserves current and legacy error labels with their event counts", () => {
    chartState.errorRows.push(
      { "error.type": "TimeoutError", event_count: 7 },
      { error: { type: "ValidationError" }, event_count: 3 },
      { error_type: "LegacyGroupedError", event_count: 2 },
      { event_name: "LegacyEvent", event_count: 1 },
      { error_code: "E_STREAM", count: 4 },
    );

    renderToStaticMarkup(<OverviewPage />);

    expect(chartState.barChartData).toEqual([
      [
        { name: "TimeoutError", count: 7 },
        { name: "ValidationError", count: 3 },
        { name: "LegacyGroupedError", count: 2 },
        { name: "LegacyEvent", count: 1 },
        { name: "E_STREAM", count: 4 },
      ],
    ]);
  });
});
