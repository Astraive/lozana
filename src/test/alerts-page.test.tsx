// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import AlertsPage from "@/pages/alerts";
import { PRESET_ALERT_MONITORS, useAlertsStore } from "@/stores/alerts.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";
import type { AlertEvaluationRecord, AlertMonitor, NotificationChannel } from "@/types/alerts";

const {
  navigateMock,
  testCortexConnectionMock,
  queryLqlEventsMock,
  toastMock,
  cortexAlertsMocks,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  testCortexConnectionMock: vi.fn(),
  queryLqlEventsMock: vi.fn(),
  toastMock: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
  cortexAlertsMocks: {
    listCortexMonitors: vi.fn(),
    createCortexMonitor: vi.fn(),
    updateCortexMonitor: vi.fn(),
    deleteCortexMonitor: vi.fn(),
    testCortexMonitor: vi.fn(),
    silenceCortexMonitor: vi.fn(),
    unsilenceCortexMonitor: vi.fn(),
    getCortexMonitorHistory: vi.fn(),
    listCortexAlertHistory: vi.fn(),
    listCortexChannels: vi.fn(),
    createCortexChannel: vi.fn(),
    updateCortexChannel: vi.fn(),
    deleteCortexChannel: vi.fn(),
    testCortexChannel: vi.fn(),
    subscribeCortexAlerts: vi.fn(() => () => {}),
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

vi.mock("@/lib/api/cortex-alerts", () => cortexAlertsMocks);

vi.mock("@/lib/api/events", () => ({
  queryLqlEvents: queryLqlEventsMock,
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

const MOCK_CHANNELS: NotificationChannel[] = [
  {
    id: "ch-pd",
    name: "PagerDuty On-Call",
    type: "pagerduty",
    enabled: true,
    config: { routing_key: "••••••••", severity: "critical" },
    hasSecret: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "ch-slack",
    name: "Slack #ops-alerts",
    type: "slack",
    enabled: true,
    config: { webhook_url: "••••••••", channel: "#ops-alerts" },
    hasSecret: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

const MOCK_MONITORS: AlertMonitor[] = [
  {
    id: "mon-1",
    name: "High Error Rate",
    description: "Detects elevated error volume",
    query: 'from events | where level = "error" | summarize count()',
    operator: ">",
    threshold: 100,
    recoveryThreshold: 70,
    window: "1m",
    intervalSeconds: 60,
    severity: "critical",
    enabled: true,
    icon: "shield",
    channelIds: ["ch-pd", "ch-slack"],
    state: "firing",
    lastValue: 142,
    lastEvaluatedAt: "2026-01-01T14:18:02Z",
    lastTransitionAt: "2026-01-01T14:04:00Z",
    incidentId: "INC-402",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T14:18:02Z",
  },
];

const MOCK_HISTORY: AlertEvaluationRecord[] = [
  {
    id: "ev-1",
    monitorId: "mon-1",
    monitorName: "High Error Rate",
    severity: "critical",
    state: "firing",
    previousState: "ok",
    transitioned: true,
    value: 142,
    threshold: 100,
    durationMs: 14,
    incidentId: "INC-402",
    silenced: false,
    evaluatedAt: "2026-01-01T14:18:02Z",
  },
];

describe("Alerts console page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAlertsStore.setState({
      monitors: PRESET_ALERT_MONITORS,
      channels: [],
      history: [],
      cortexSynced: false,
      isSyncing: false,
      syncError: null,
    });
    useDashboardStore.setState({
      dashboards: STARTER_PRESETS,
      activeDashboardId: STARTER_PRESETS[0].id,
    });
    testCortexConnectionMock.mockResolvedValue({
      ok: true,
      status: 200,
      latencyMs: 14,
    });
    cortexAlertsMocks.listCortexMonitors.mockResolvedValue(MOCK_MONITORS);
    cortexAlertsMocks.listCortexChannels.mockResolvedValue(MOCK_CHANNELS);
    cortexAlertsMocks.listCortexAlertHistory.mockResolvedValue(MOCK_HISTORY);
    cortexAlertsMocks.getCortexMonitorHistory.mockResolvedValue({
      evaluations: MOCK_HISTORY,
      deliveries: [],
      silences: [],
    });
    cortexAlertsMocks.subscribeCortexAlerts.mockReturnValue(() => {});
    queryLqlEventsMock.mockResolvedValue({
      columns: ["count"],
      rows: [{ count: 142 }],
      duration_ms: 12,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows Cortex Scheduled mode, syncs monitors/channels/history, and renders detail drawer", async () => {
    render(<AlertsPage />);

    await waitFor(() => {
      expect(screen.getByText("Cortex Scheduled")).toBeTruthy();
      expect(screen.getByText("Cortex Connected (14ms)")).toBeTruthy();
    });

    // Monitor card + detail drawer rendered
    expect(screen.getByRole("tab", { name: "Monitors (1)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Firing History (1)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Notification Channels (2)" })).toBeTruthy();

    // Detail drawer shows linked incident chip and routes
    const drawer = screen.getByLabelText("Details for High Error Rate");
    expect(within(drawer).getByText("Incident INC-402")).toBeTruthy();
    expect(within(drawer).getByText("PagerDuty On-Call")).toBeTruthy();
    expect(within(drawer).getByText("Slack #ops-alerts")).toBeTruthy();

    // Clicking incident chip navigates to /incidents
    fireEvent.click(within(drawer).getByText("Incident INC-402"));
    expect(navigateMock).toHaveBeenCalledWith("/incidents");
  });

  it("switches to Firing History and Notification Channels tabs and tests channel delivery", async () => {
    cortexAlertsMocks.testCortexChannel.mockResolvedValueOnce({
      id: "del-1",
      monitorId: "test",
      channelId: "ch-pd",
      channelName: "PagerDuty On-Call",
      channelType: "pagerduty",
      eventType: "test",
      status: "delivered",
      attempts: 1,
      httpStatus: 202,
      deliveredAt: "2026-01-01T15:00:00Z",
    });

    render(<AlertsPage />);
    await waitFor(() => {
      expect(screen.getByText("Cortex Scheduled")).toBeTruthy();
    });

    // Firing History tab
    fireEvent.click(screen.getByRole("tab", { name: "Firing History (1)" }));
    expect(screen.getByText(/Firing & State Transition History/i)).toBeTruthy();

    // Notification Channels tab
    fireEvent.click(screen.getByRole("tab", { name: "Notification Channels (2)" }));
    expect(screen.getByText("PagerDuty On-Call")).toBeTruthy();
    const pdCard = screen.getByText("PagerDuty On-Call").closest("article");
    fireEvent.click(within(pdCard!).getByRole("button", { name: /Test Delivery/i }));

    await waitFor(() => {
      expect(cortexAlertsMocks.testCortexChannel).toHaveBeenCalledWith("ch-pd");
      expect(within(pdCard!).getByText(/Delivered \(HTTP 202\)/i)).toBeTruthy();
    });
  });

  it("falls back to Local Mode when Cortex is offline and runs window-aware dry runs", async () => {
    testCortexConnectionMock.mockResolvedValueOnce({
      ok: false,
      status: 0,
      latencyMs: 5,
      error: "Failed to fetch",
    });

    render(<AlertsPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Cortex Offline").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("Local Mode")).toBeTruthy();

    const firstCard = screen.getByLabelText("Select monitor High Error Rate");
    fireEvent.click(within(firstCard).getByRole("button", { name: /Test Now/i }));

    await waitFor(() => {
      expect(within(firstCard).getByText("142/min")).toBeTruthy();
      expect(within(firstCard).getByText("Firing")).toBeTruthy();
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

  it("creates a Cortex-backed monitor with schedule, recovery threshold, and notification channels", async () => {
    cortexAlertsMocks.createCortexMonitor.mockResolvedValueOnce({
      ...MOCK_MONITORS[0],
      id: "mon-new",
      name: "Checkout Latency",
      query: 'from events | where service = "checkout" | summarize count()',
      threshold: 25,
      recoveryThreshold: 15,
      intervalSeconds: 300,
      channelIds: ["ch-slack"],
      state: "pending",
    });

    render(<AlertsPage />);
    await waitFor(() => {
      expect(screen.getByText("Cortex Scheduled")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /New Monitor/i }));

    fireEvent.change(await screen.findByLabelText("Monitor Name"), {
      target: { value: "Checkout Latency" },
    });
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: 'from events | where service = "checkout" | summarize count()' },
    });
    fireEvent.change(screen.getByLabelText("Threshold"), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText("Recovery Threshold"), {
      target: { value: "15" },
    });
    fireEvent.change(screen.getByLabelText("Evaluation Schedule"), {
      target: { value: "300" },
    });
    fireEvent.click(screen.getByLabelText(/Slack #ops-alerts/i));

    fireEvent.click(screen.getByRole("button", { name: "Create Monitor" }));

    await waitFor(() => {
      expect(cortexAlertsMocks.createCortexMonitor).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Checkout Latency",
          threshold: 25,
          recoveryThreshold: 15,
          intervalSeconds: 300,
          channelIds: ["ch-slack"],
        }),
      );
    });
  });

  it("navigates to /explore with encoded LQL query on Run in Explore", async () => {
    render(<AlertsPage />);
    await waitFor(() => {
      expect(screen.getByText("Cortex Scheduled")).toBeTruthy();
    });

    const firstCard = screen.getByLabelText("Select monitor High Error Rate");
    fireEvent.click(within(firstCard).getByRole("button", { name: /Run in Explore/i }));

    expect(navigateMock).toHaveBeenCalledWith(
      `/explore?q=${encodeURIComponent('from events | where timestamp >= ago(1m) | where level = "error" | summarize count()')}`,
    );
  });

  it("shows explicit timestamp override notice in New Monitor modal", async () => {
    render(<AlertsPage />);
    await waitFor(() => {
      expect(screen.getByText("Cortex Scheduled")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /New Monitor/i }));

    const queryInput = await screen.findByLabelText("LQL Query");
    expect(screen.getByText(/Effective window:/i)).toBeTruthy();

    fireEvent.change(queryInput, {
      target: {
        value: 'from events | where timestamp >= ago(30m) | where service = "checkout" | summarize count()',
      },
    });
    expect(
      screen.getByText(/its own time window will be used instead of the Time Window selector/i),
    ).toBeTruthy();
  });
});
