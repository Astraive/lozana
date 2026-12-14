// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({
  health: {
    status: "ok",
    version: "0.4.2",
    uptime: "1m 0s",
    events_ingested: 12,
    events_accepted: 12,
    events_rejected: 0,
    events_dropped: 0,
    events_quarantined: 0,
    dlq_size: 0,
    sinks: [
      {
        name: "primary",
        status: "healthy",
      } as unknown as { name: string; status: string; events_written: number; errors: number },
    ],
  },
}));

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: vi.fn().mockResolvedValue([
      {
        name: "primary",
        backend: "duckdb",
        enabled: true,
        primary: true,
        capabilities: ["query", "health"],
        health: "unhealthy",
      },
    ]),
  };
});

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    data: state.health,
    isLoading: false,
    isError: false,
    error: null,
  }),
  useTopServices: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useTopErrors: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useErrorSummary: () => ({ data: { rows: [{ event_count: 0 }] }, isLoading: false, isError: false }),
  useEventsOverTime: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
}));

vi.mock("@/components/live/LiveTailView", () => ({
  LiveTailView: () => <div>Mock live tail</div>,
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

import CollectorPage from "@/pages/collector";
import OverviewPage from "@/pages/overview";
import SettingsPage from "@/pages/settings";

const originalFetch = globalThis.fetch;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  cleanup();
});

describe("Sink counter guards and Settings database test", () => {
  it("renders CollectorPage sinks without throwing when counters are missing", async () => {
    render(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));

    await screen.findByText("Active Storage Sinks");
    expect(screen.getAllByText("primary").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("renders OverviewPage sinks without throwing when counters are missing", () => {
    const { container } = render(<OverviewPage />);
    expect(screen.getByText("Sink Health")).toBeTruthy();
    expect(screen.getByText("primary")).toBeTruthy();
    expect(container.textContent).toContain("—");
  });

  it("renders structured failure state in SettingsPage when database test returns unhealthy probe", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          connection: "primary",
          backend: "duckdb",
          healthy: false,
          duration_ms: 23,
          error: "connection_test_failed",
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <SettingsPage />
      </MemoryRouter>
    );
    const testButton = await screen.findByRole("button", { name: "Test" });
    fireEvent.click(testButton);

    await screen.findByText("connection_test_failed (23ms)");
  });
});
