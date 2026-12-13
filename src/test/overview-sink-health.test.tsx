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
    sinks: [{ name: "warehouse", status: "offline", errors: 0, events_written: 7 }] as Array<{
      name: string;
      status: string;
      errors?: number;
      events_written?: number;
      circuit_state?: string;
    }>,
  },
  errorSummary: {
    data: { rows: [{ event_count: 0 }] } as { rows: Record<string, unknown>[] } | undefined,
    isLoading: false,
    isError: false,
  },
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ data: state.health, isLoading: false, isError: false, error: null }),
  useTopServices: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useTopErrors: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useErrorSummary: () => state.errorSummary,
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

  it("renders a dash placeholder when sink counters are omitted", () => {
    state.health.sinks = [{ name: "duckdb", status: "healthy", circuit_state: "not_configured" }];
    render(<OverviewPage />);
    const sinkTile = screen.getByText("duckdb").closest(".rounded-lg.border");
    expect(sinkTile?.textContent).toContain("—");
    expect(sinkTile?.textContent).toContain("Healthy");
    expect(sinkTile?.textContent).not.toContain("errors");
  });

  it("computes error rate from application error events instead of ingest rejections", () => {
    state.health = {
      status: "ok",
      events_ingested: 20,
      events_accepted: 18,
      events_rejected: 2,
      dlq_size: 0,
      sinks: [],
    };
    state.errorSummary = {
      data: { rows: [{ event_count: 5 }] },
      isLoading: false,
      isError: false,
    };

    render(<OverviewPage />);
    const errorRateCard = screen.getByText("Error Rate").closest("[data-slot='card']") ?? screen.getByText("Error Rate").parentElement?.parentElement;
    expect(errorRateCard?.textContent).toContain("25.0%");
    expect(errorRateCard?.textContent).toContain("5 error events");
    expect(errorRateCard?.textContent).not.toContain("rejected");
  });

  it("renders a dash placeholder for error rate when zero events exist", () => {
    state.health = {
      status: "ok",
      events_ingested: 0,
      events_accepted: 0,
      events_rejected: 0,
      dlq_size: 0,
      sinks: [],
    };
    state.errorSummary = {
      data: { rows: [{ event_count: 0 }] },
      isLoading: false,
      isError: false,
    };

    render(<OverviewPage />);
    const errorRateCard = screen.getByText("Error Rate").closest("[data-slot='card']") ?? screen.getByText("Error Rate").parentElement?.parentElement;
    expect(errorRateCard?.textContent).toContain("—");
    expect(errorRateCard?.textContent).not.toContain("0.0%");
  });

  it("renders a dash placeholder for error rate when error summary query fails", () => {
    state.health = {
      status: "ok",
      events_ingested: 50,
      events_accepted: 50,
      events_rejected: 0,
      dlq_size: 0,
      sinks: [],
    };
    state.errorSummary = {
      data: undefined,
      isLoading: false,
      isError: true,
    };

    render(<OverviewPage />);
    const errorRateCard = screen.getByText("Error Rate").closest("[data-slot='card']") ?? screen.getByText("Error Rate").parentElement?.parentElement;
    expect(errorRateCard?.textContent).toContain("—");
    expect(errorRateCard?.textContent).toContain("Error summary unavailable");
    expect(errorRateCard?.textContent).not.toContain("0.0%");
  });
});
