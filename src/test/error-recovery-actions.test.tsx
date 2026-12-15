// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const hooksState = vi.hoisted(() => ({
  health: {
    data: undefined as Record<string, unknown> | undefined,
    isLoading: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  services: {
    data: { rows: [] as Record<string, unknown>[] },
    isLoading: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  errors: {
    data: { rows: [] as Record<string, unknown>[] },
    isLoading: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  errorSummary: {
    data: { rows: [{ event_count: 1_686 }] as Record<string, unknown>[] },
    isLoading: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  eventsOverTime: {
    data: { rows: [] as Record<string, unknown>[] },
    isLoading: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  connectionsError: false,
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => hooksState.health,
  useTopServices: () => hooksState.services,
  useTopErrors: () => hooksState.errors,
  useErrorSummary: () => hooksState.errorSummary,
  useEventsOverTime: () => hooksState.eventsOverTime,
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () =>
    hooksState.connectionsError
      ? Promise.reject(new Error("connections endpoint unreachable"))
      : Promise.resolve([]),
}));

vi.mock("@/components/live/LiveTailView", () => ({
  LiveTailView: () => <div>Mock live tail</div>,
}));

vi.mock("@/stores/app.store", () => {
  const state = {
    collectorUrl: "http://localhost:9308",
    activeCollector: "",
    activeEnvironment: "all",
    timeRange: { type: "relative" as const, preset: "1h" as const },
  };
  return {
    useAppStore: (selector?: (s: typeof state) => unknown) =>
      typeof selector === "function" ? selector(state) : state,
  };
});

vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  BarChart: () => null,
  Bar: () => null,
  LineChart: () => null,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

import OverviewPage from "@/pages/overview";
import CollectorPage from "@/pages/collector";

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  hooksState.health = {
    data: {
      status: "ok",
      version: "1.4.2",
      uptime: "4d 12h",
      events_ingested: 142_890,
      events_accepted: 141_204,
      events_rejected: 1_686,
      events_dropped: 0,
      events_quarantined: null,
      dlq_size: null,
      queue_depth: 18,
      queue_mode: "spool",
      sinks: [
        { name: "duckdb-primary", status: "healthy", events_written: 141_204, errors: 0 },
      ],
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  hooksState.services = {
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  hooksState.errors = {
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  hooksState.errorSummary = {
    data: { rows: [{ event_count: 1_686 }] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  hooksState.eventsOverTime = {
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  hooksState.connectionsError = false;
});

afterEach(() => cleanup());

function renderWithRouter(element: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={element} />
        <Route path="/settings" element={<div>Settings Page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Overview adapted KPIs and error recovery actions", () => {
  it("renders live adapted ingestion counts, Queue Depth, and uptime matching Sink Health", () => {
    renderWithRouter(<OverviewPage />);

    expect(screen.getByText((142_890).toLocaleString())).toBeTruthy();
    expect(screen.getByText(`${(141_204).toLocaleString()} accepted`)).toBeTruthy();
    expect(screen.getByText("1.2%")).toBeTruthy();
    expect(screen.getByText(`${(1_686).toLocaleString()} error events`)).toBeTruthy();
    expect(screen.getByText("Queue Depth")).toBeTruthy();
    expect(screen.getByText("18")).toBeTruthy();
    expect(screen.getByText("Spool mode · DLQ not reported")).toBeTruthy();
    expect(screen.getByText("1.4.2")).toBeTruthy();
    expect(screen.getByText("Healthy · Uptime 4d 12h")).toBeTruthy();
  });

  it("provides Retry and Open Settings actions on all four Overview error states", () => {
    hooksState.eventsOverTime.isError = true;
    hooksState.eventsOverTime.error = new Error("event volume timeout");
    hooksState.errors.isError = true;
    hooksState.errors.error = new Error("top errors failed");
    hooksState.services.isError = true;
    hooksState.services.error = new Error("top services failed");
    hooksState.health.isError = true;
    hooksState.health.error = new Error("collector offline");

    renderWithRouter(<OverviewPage />);

    const retryButtons = screen.getAllByRole("button", { name: "Retry" });
    const settingsLinks = screen.getAllByRole("link", { name: "Open Settings" });

    expect(retryButtons).toHaveLength(4);
    expect(settingsLinks).toHaveLength(4);

    for (const link of settingsLinks) {
      expect(link.getAttribute("href")).toBe("/settings");
    }

    retryButtons.forEach((button) => fireEvent.click(button));
    expect(hooksState.eventsOverTime.refetch).toHaveBeenCalledTimes(1);
    expect(hooksState.errors.refetch).toHaveBeenCalledTimes(1);
    expect(hooksState.services.refetch).toHaveBeenCalledTimes(1);
    expect(hooksState.health.refetch).toHaveBeenCalledTimes(1);

    fireEvent.click(settingsLinks[0]);
    expect(screen.getByText("Settings Page")).toBeTruthy();
  });
});

describe("Collector adapted KPIs and error recovery actions", () => {
  it("displays live ingested/accepted counts and em-dash with caption for omitted Quarantined and DLQ", async () => {
    renderWithRouter(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));
    await screen.findByText("No configured connections.");

    expect(screen.getByText((142_890).toLocaleString())).toBeTruthy();
    expect(screen.getAllByText((141_204).toLocaleString()).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByText("Not reported by collector")).toBeTruthy();
    expect(screen.getByText("Not reported · Queue depth 18")).toBeTruthy();
  });

  it("provides Retry and Open Settings actions on Collector health and database connection errors", async () => {
    hooksState.health.data = undefined;
    hooksState.health.isError = true;
    hooksState.health.error = new Error("collector unreachable");
    hooksState.connectionsError = true;

    renderWithRouter(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));
    await screen.findByText("Failed to load database connections");

    const retryButtons = screen.getAllByRole("button", { name: "Retry" });
    const settingsLinks = screen.getAllByRole("link", { name: "Open Settings" });

    expect(retryButtons).toHaveLength(2);
    expect(settingsLinks).toHaveLength(2);
    for (const link of settingsLinks) {
      expect(link.getAttribute("href")).toBe("/settings");
    }

    fireEvent.click(retryButtons[0]);
    expect(hooksState.health.refetch).toHaveBeenCalledTimes(1);

    fireEvent.click(settingsLinks[0]);
    expect(screen.getByText("Settings Page")).toBeTruthy();
  });
});
