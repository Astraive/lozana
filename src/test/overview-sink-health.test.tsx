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

describe("Overview sink health", () => {
  it("shows offline with unhealthy styling even when there are no errors", () => {
    const { container } = render(<OverviewPage />);
    const status = screen.getByText("Offline");
    const sinkCard = status.closest(".rounded-lg.border");

    expect(sinkCard?.className).toContain("border-destructive/20");
    expect(sinkCard?.querySelector(".bg-destructive.animate-pulse")).not.toBeNull();
    expect(sinkCard?.textContent).not.toContain("Healthy");
    expect(sinkCard?.textContent).not.toContain("0 errors");
    expect(container.textContent).toContain("7");
  });

  it("keeps a healthy zero-error sink label and styling aligned", () => {
    state.health.sinks = [{ name: "warehouse", status: "ok", errors: 0, events_written: 7 }];
    const { container } = render(<OverviewPage />);
    const sinkTile = screen.getByText("warehouse").closest(".rounded-lg.border");
    expect(sinkTile?.textContent).toContain("Healthy");
    expect(sinkTile?.className).toContain("border-primary/20");
    expect(sinkTile?.querySelector(".bg-primary")).not.toBeNull();
    expect(container.textContent).not.toContain("0 errors");
  });
});
