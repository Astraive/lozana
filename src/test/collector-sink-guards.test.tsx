// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { SinkHealth } from "@/types/event";

const state = vi.hoisted(() => ({
  health: {
    status: "ok",
    version: "0.4.2",
    uptime: "1m 0s",
    events_ingested: 10,
    events_accepted: 10,
    events_rejected: 0,
    events_dropped: 0,
    events_quarantined: 0,
    dlq_size: 0,
    sinks: [] as SinkHealth[],
  },
  testDatabaseConnection: vi.fn(),
  listDatabaseConnections: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    data: state.health,
    isLoading: false,
    isError: false,
    error: null,
  }),
  useTopServices: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useTopErrors: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useErrorSummary: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
  useEventsOverTime: () => ({ data: { rows: [] }, isLoading: false, isError: false }),
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: (...args: unknown[]) => state.listDatabaseConnections(...args),
  testDatabaseConnection: (...args: unknown[]) => state.testDatabaseConnection(...args),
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

vi.mock("@/stores/app.store", () => ({
  useAppStore: () => ({
    collectorUrl: "http://localhost:9308",
    cortexUrl: "http://localhost:9312",
    wsUrl: "ws://localhost:9308/ws/tail",
    apiKey: "",
    cortexApiKey: "",
    activeCollector: "",
    activeEnvironment: "all",
    autoRefreshInterval: 0,
    setCollectorUrl: vi.fn(),
    setCortexUrl: vi.fn(),
    setWsUrl: vi.fn(),
    setApiKey: vi.fn(),
    setCortexApiKey: vi.fn(),
    setActiveCollector: vi.fn(),
    setActiveEnvironment: vi.fn(),
    setAutoRefreshInterval: vi.fn(),
    resetConnectionDefaults: vi.fn(),
  }),
}));

import CollectorPage from "@/pages/collector";
import OverviewPage from "@/pages/overview";
import SettingsPage from "@/pages/settings";

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.listDatabaseConnections.mockReset();
  state.testDatabaseConnection.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("Sink counter guards and Settings database test feedback", () => {
  it("renders CollectorPage sinks without throwing when counters are undefined", async () => {
    state.listDatabaseConnections.mockResolvedValue([]);
    state.health.sinks = [
      { name: "primary", status: "healthy" } as unknown as SinkHealth,
    ];

    render(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));
    await screen.findByText("primary");

    expect(screen.getByText("primary")).toBeTruthy();
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("renders OverviewPage sinks without throwing when counters are undefined", () => {
    state.health.sinks = [
      { name: "primary", status: "healthy" } as unknown as SinkHealth,
    ];

    const { container } = render(<OverviewPage />);
    expect(screen.getByText("primary")).toBeTruthy();
    expect(container.textContent).toContain("—");
  });

  it("renders SettingsPage unhealthy database probe with failure reason and latency", async () => {
    state.listDatabaseConnections.mockResolvedValue([
      {
        name: "primary",
        backend: "duckdb",
        enabled: true,
        primary: true,
        capabilities: ["query"],
        health: "healthy",
      },
    ]);
    state.testDatabaseConnection.mockResolvedValue({
      connection: "primary",
      backend: "duckdb",
      healthy: false,
      duration_ms: 42,
      error: "connection_test_failed",
    });

    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <SettingsPage />
      </MemoryRouter>
    );
    const testButtons = await screen.findAllByRole("button", { name: "Test" });
    fireEvent.click(testButtons[0]);

    expect(await screen.findByText("connection_test_failed (42ms)")).toBeTruthy();
  });
});
