// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  health: {
    status: "ok",
    events_ingested: 12,
    events_accepted: 0,
    events_rejected: 0,
    dlq_size: 0,
    sinks: [{ name: "warehouse", status: "offline", errors: 0, events_written: 7 }],
  },
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ data: state.health, isLoading: false, isError: false, error: null }),
  useTopServices: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useTopErrors: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useErrorSummary: () => ({ data: { rows: [{ event_count: 0 }] }, isLoading: false, isError: false }),
  useEventsOverTime: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
}));
vi.mock("recharts", () => ({
  BarChart: () => null,
  Bar: () => null,
  LineChart: () => null,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ResponsiveContainer: () => null,
}));

import OverviewPage from "@/pages/overview";

afterEach(() => cleanup());

describe("Overview sink status", () => {
  it("shows offline status with unhealthy styling and reports errors separately", () => {
    const { container } = render(<OverviewPage />);
    const status = screen.getByText("Offline");
    const sinkCard = status.closest(".rounded-lg.border");

    expect(sinkCard?.className).toContain("border-destructive/20");
    expect(sinkCard?.textContent).not.toContain("Healthy");
    expect(sinkCard?.textContent).toContain("7");
    expect(container.textContent).not.toContain("0 errors");
  });
});
