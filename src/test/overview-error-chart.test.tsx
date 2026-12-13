import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chartState = vi.hoisted(() => ({
  response: { columns: [] as string[], rows: [] as Array<Record<string, unknown>> },
  requests: [] as Array<{ path: string; body: Record<string, unknown> }>,
  serviceRows: [] as Array<Record<string, unknown>>,
  errorRows: [] as Array<Record<string, unknown>>,
  barChartData: [] as unknown[],
}));

vi.mock("@/lib/api/client", () => ({
  postJSON: async (path: string, body: Record<string, unknown>) => {
    chartState.requests.push({ path, body });
    return chartState.response;
  },
  fetchJSON: vi.fn(),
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
  useTopServices: () => ({
    data: { rows: chartState.serviceRows },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useTopErrors: () => ({
    data: { rows: chartState.errorRows },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useErrorSummary: () => ({ data: { rows: [{ event_count: 0 }] }, error: null, isLoading: false, isError: false }),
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

import { getTopErrors } from "@/lib/api/events";
import OverviewPage from "@/pages/overview";

beforeEach(() => {
  chartState.response = { columns: [], rows: [] };
  chartState.requests.length = 0;
  chartState.serviceRows.length = 0;
  chartState.errorRows.length = 0;
  chartState.barChartData.length = 0;
});

describe("Overview top-error chart data", () => {
  it("preserves actual producer labels, service labels and legacy error labels", async () => {
    chartState.response = {
      columns: ["error.type", "event_count"],
      rows: [
        { "error.type": "TimeoutError", event_count: 7 },
        { "error.type": "ValidationError", event_count: 3 },
      ],
    };
    chartState.serviceRows.push({ service: "checkout", event_count: 11 });

    const result = await getTopErrors(8);
    chartState.errorRows.push(...result.rows, { error_code: "E_STREAM", count: 4 });

    renderToStaticMarkup(<OverviewPage />);

    expect(chartState.requests).toHaveLength(1);
    expect(chartState.requests[0].path).toBe("/lql/query");
    expect(String(chartState.requests[0].body.query)).toContain("by error.type");
    expect(chartState.barChartData).toContainEqual([{ name: "checkout", count: 11 }]);
    expect(chartState.barChartData).toContainEqual([
      { name: "TimeoutError", count: 7 },
      { name: "ValidationError", count: 3 },
      { name: "E_STREAM", count: 4 },
    ]);
  });
});
