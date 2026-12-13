// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import AlertsPage from "@/pages/alerts";
import { PRESET_ALERT_MONITORS, useAlertsStore } from "@/stores/alerts.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

const { navigateMock, testCortexConnectionMock, queryLqlEventsMock, toastMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  testCortexConnectionMock: vi.fn(),
  queryLqlEventsMock: vi.fn(),
  toastMock: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return {
    ...actual,
    testCortexConnection: testCortexConnectionMock,
    getCortexUrl: () => "http://localhost:9312",
  };
});

vi.mock("@/lib/api/events", () => ({
  queryLqlEvents: queryLqlEventsMock,
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

describe("Alerts workbench page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAlertsStore.setState({ monitors: PRESET_ALERT_MONITORS });
    useDashboardStore.setState({
      dashboards: STARTER_PRESETS,
      activeDashboardId: STARTER_PRESETS[0].id,
    });
    testCortexConnectionMock.mockResolvedValue({
      ok: true,
      status: 200,
      latencyMs: 14,
    });
    queryLqlEventsMock.mockResolvedValue({
      columns: ["count"],
      rows: [{ count: 142 }],
      duration_ms: 12,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows Local Mode, Cortex Connected with latency, and zero disabled buttons", async () => {
    render(<AlertsPage />);

    expect(screen.getByText("Local Mode")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("Cortex Connected (14ms)")).toBeTruthy();
    });
    expect(screen.queryByText("Alert engine not connected")).toBeNull();

    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("shows Cortex Offline when unreachable, retries on click, and navigates to /settings", async () => {
    testCortexConnectionMock.mockResolvedValueOnce({
      ok: false,
      status: 0,
      latencyMs: 5,
      error: "Failed to fetch",
    });

    render(<AlertsPage />);

    await waitFor(() => {
      expect(screen.getByText("Cortex Offline")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Open Settings/i }));
    expect(navigateMock).toHaveBeenCalledWith("/settings");

    testCortexConnectionMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      latencyMs: 9,
    });
    fireEvent.click(screen.getByRole("button", { name: /Retry Check/i }));
    await waitFor(() => {
      expect(screen.getByText("Cortex Connected (9ms)")).toBeTruthy();
    });
  });

  it("evaluates a rule live on Test Now with a scoped time window and displays Breaching status", async () => {
    render(<AlertsPage />);

    const firstCard = screen.getByText("High Error Rate").closest("article");
    expect(firstCard).toBeTruthy();
    expect(within(firstCard!).getByText("Window: last 1m")).toBeTruthy();

    fireEvent.click(within(firstCard!).getByRole("button", { name: /Test Now/i }));

    await waitFor(() => {
      expect(within(firstCard!).getByText("Current: 142/min")).toBeTruthy();
      expect(within(firstCard!).getByText("Breaching")).toBeTruthy();
    });
    expect(queryLqlEventsMock).toHaveBeenCalledWith(
      'from events | where timestamp >= ago(1m) | where level = "error" | summarize count()',
      {},
      1000,
      undefined,
    );
    // Stored monitor query in Zustand remains unmutated
    expect(useAlertsStore.getState().monitors[0].query).toBe(
      'from events | where level = "error" | summarize count()',
    );
  });

  it("navigates to /explore with time-scoped encoded LQL query on Run in Explore", () => {
    render(<AlertsPage />);

    const firstCard = screen.getByText("High Error Rate").closest("article");
    fireEvent.click(within(firstCard!).getByRole("button", { name: /Run in Explore/i }));

    expect(navigateMock).toHaveBeenCalledWith(
      `/explore?q=${encodeURIComponent('from events | where timestamp >= ago(1m) | where level = "error" | summarize count()')}`,
    );
  });

  it("pins a monitor panel with time-scoped LQL query to the active dashboard and shows a confirmation toast", () => {
    const initialCount = useDashboardStore.getState().getActiveDashboard()!.panels.length;
    render(<AlertsPage />);

    const firstCard = screen.getByText("High Error Rate").closest("article");
    fireEvent.click(within(firstCard!).getByRole("button", { name: /Pin to Dashboard/i }));

    const updatedPanels = useDashboardStore.getState().getActiveDashboard()!.panels;
    expect(updatedPanels).toHaveLength(initialCount + 1);
    const added = updatedPanels[updatedPanels.length - 1];
    expect(added.title).toBe("High Error Rate");
    expect(added.query).toBe(
      'from events | where timestamp >= ago(1m) | where level = "error" | summarize count()',
    );
    expect(toastMock.success).toHaveBeenCalled();
  });

  it("displays window pills for presets and override badge when query has an explicit timestamp filter", async () => {
    useAlertsStore.setState({
      monitors: [
        ...PRESET_ALERT_MONITORS,
        {
          id: "custom-ts-monitor",
          name: "Custom Window Monitor",
          description: "Has explicit timestamp filter",
          query: 'from events | where timestamp >= ago(30m) | where level = "error" | summarize count()',
          operator: ">",
          threshold: 5,
          window: "1m",
          severity: "warning",
          enabled: true,
          icon: "bell",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    render(<AlertsPage />);

    const paymentCard = screen.getByText("Payment Failures").closest("article");
    expect(within(paymentCard!).getByText("Window: last 10m")).toBeTruthy();

    const dropsCard = screen.getByText("Collector Drops").closest("article");
    expect(within(dropsCard!).getByText("Window: All time")).toBeTruthy();

    const customCard = screen.getByText("Custom Window Monitor").closest("article");
    expect(within(customCard!).getByText("Query time filter")).toBeTruthy();

    fireEvent.click(within(customCard!).getByRole("button", { name: /Test Now/i }));

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledWith(
        'from events | where timestamp >= ago(30m) | where level = "error" | summarize count()',
        {},
        1000,
        undefined,
      );
    });
  });

  it("creates a custom monitor via New Monitor modal and shows override notice for explicit timestamp filters", async () => {
    render(<AlertsPage />);

    fireEvent.click(screen.getByRole("button", { name: /New Monitor/i }));

    const nameInput = await screen.findByLabelText("Monitor Name");
    const queryInput = screen.getByLabelText("LQL Query");
    const thresholdInput = screen.getByLabelText("Threshold");

    expect(screen.getByText(/Effective window:/i)).toBeTruthy();

    fireEvent.change(queryInput, {
      target: {
        value: 'from events | where timestamp >= ago(30m) | where service = "checkout" | summarize count()',
      },
    });
    expect(screen.getByText(/its own time window will be used instead of the Time Window selector/i)).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: "Checkout Latency" } });
    fireEvent.change(queryInput, {
      target: { value: 'from events | where service = "checkout" | summarize count()' },
    });
    fireEvent.change(thresholdInput, { target: { value: "25" } });

    fireEvent.click(screen.getByRole("button", { name: "Create Monitor" }));

    await waitFor(() => {
      expect(screen.getByText("Checkout Latency")).toBeTruthy();
    });
    expect(useAlertsStore.getState().monitors).toHaveLength(5);
  });
});
