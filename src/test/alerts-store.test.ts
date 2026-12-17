// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESET_ALERT_MONITORS, useAlertsStore } from "@/stores/alerts.store";
import type { AlertMonitor, NotificationChannel } from "@/types/alerts";

const cortexMocks = vi.hoisted(() => ({
  listCortexMonitors: vi.fn(),
  createCortexMonitor: vi.fn(),
  updateCortexMonitor: vi.fn(),
  deleteCortexMonitor: vi.fn(),
  silenceCortexMonitor: vi.fn(),
  unsilenceCortexMonitor: vi.fn(),
  listCortexAlertHistory: vi.fn(),
  listCortexChannels: vi.fn(),
  createCortexChannel: vi.fn(),
  updateCortexChannel: vi.fn(),
  deleteCortexChannel: vi.fn(),
  testCortexChannel: vi.fn(),
}));

vi.mock("@/lib/api/cortex-alerts", () => cortexMocks);

const SAMPLE_CHANNEL: NotificationChannel = {
  id: "ch-slack",
  name: "Slack #ops-alerts",
  type: "slack",
  enabled: true,
  config: { channel: "#ops-alerts", webhook_url: "••••••••" },
  hasSecret: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const SAMPLE_MONITOR: AlertMonitor = {
  id: "mon-cortex-1",
  name: "High Error Rate",
  description: "Server-side monitor",
  query: 'from events | where level = "error" | summarize count()',
  operator: ">",
  threshold: 100,
  recoveryThreshold: 70,
  window: "1m",
  intervalSeconds: 60,
  severity: "critical",
  enabled: true,
  icon: "shield",
  channelIds: ["ch-slack"],
  state: "firing",
  lastValue: 142,
  incidentId: "INC-402",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("Alerts store", () => {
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
  });

  afterEach(() => {
    useAlertsStore.setState({
      monitors: PRESET_ALERT_MONITORS,
      channels: [],
      history: [],
      cortexSynced: false,
      isSyncing: false,
      syncError: null,
    });
  });

  it("seeds with the four preset LQL monitors in offline fallback mode", () => {
    const { monitors, cortexSynced } = useAlertsStore.getState();
    expect(cortexSynced).toBe(false);
    expect(monitors).toHaveLength(4);
    expect(monitors.map((m) => m.name)).toEqual([
      "High Error Rate",
      "Payment Failures",
      "Slow Requests",
      "Collector Drops",
    ]);
  });

  it("creates, updates, duplicates, toggles, silences, and deletes monitors in offline mode", async () => {
    const created = await useAlertsStore.getState().addMonitor({
      name: "Checkout Latency",
      description: "Tracks slow checkout calls",
      query: 'from events | where service = "checkout" and duration_ms > 2000 | summarize count()',
      operator: ">=",
      threshold: 25,
      recoveryThreshold: 15,
      window: "5m",
      intervalSeconds: 300,
      severity: "critical",
    });

    expect(useAlertsStore.getState().monitors).toHaveLength(5);
    expect(created.name).toBe("Checkout Latency");
    expect(created.recoveryThreshold).toBe(15);
    expect(created.intervalSeconds).toBe(300);

    // Update
    const updated = await useAlertsStore.getState().updateMonitor(created.id, {
      name: "Checkout p95 Latency",
      threshold: 40,
      severity: "warning",
    });
    expect(updated?.name).toBe("Checkout p95 Latency");
    expect(updated?.threshold).toBe(40);

    // Duplicate
    const copy = await useAlertsStore.getState().duplicateMonitor(created.id);
    expect(copy?.name).toBe("Checkout p95 Latency (Copy)");

    // Silence & unsilence
    const silenced = await useAlertsStore.getState().silenceMonitor(created.id, 60);
    expect(silenced?.silencedUntil).toBeTruthy();
    const unsilenced = await useAlertsStore.getState().unsilenceMonitor(created.id);
    expect(unsilenced?.silencedUntil).toBeNull();

    // Toggle
    await useAlertsStore.getState().toggleMonitor(created.id);
    expect(useAlertsStore.getState().monitors.find((m) => m.id === created.id)?.enabled).toBe(false);

    // Delete
    await useAlertsStore.getState().deleteMonitor(created.id);
    await useAlertsStore.getState().deleteMonitor(copy!.id);
    expect(useAlertsStore.getState().monitors).toHaveLength(4);
  });

  it("syncs monitors, channels, and history from Cortex and applies WebSocket updates", async () => {
    cortexMocks.listCortexMonitors.mockResolvedValueOnce([SAMPLE_MONITOR]);
    cortexMocks.listCortexChannels.mockResolvedValueOnce([SAMPLE_CHANNEL]);
    cortexMocks.listCortexAlertHistory.mockResolvedValueOnce([]);

    const ok = await useAlertsStore.getState().syncFromCortex();
    expect(ok).toBe(true);
    expect(useAlertsStore.getState().cortexSynced).toBe(true);
    expect(useAlertsStore.getState().monitors).toEqual([SAMPLE_MONITOR]);
    expect(useAlertsStore.getState().channels).toEqual([SAMPLE_CHANNEL]);

    // WebSocket state update
    useAlertsStore.getState().applyWebSocketUpdate({
      event: "monitor_evaluated",
      monitor: { ...SAMPLE_MONITOR, state: "resolved", lastValue: 45 },
      evaluation: {
        id: "ev-1",
        monitorId: SAMPLE_MONITOR.id,
        monitorName: SAMPLE_MONITOR.name,
        severity: "critical",
        state: "resolved",
        previousState: "firing",
        transitioned: true,
        value: 45,
        threshold: 100,
        durationMs: 12,
        silenced: false,
        evaluatedAt: "2026-01-01T00:05:00Z",
      },
    });

    expect(useAlertsStore.getState().monitors[0].state).toBe("resolved");
    expect(useAlertsStore.getState().history).toHaveLength(1);
    expect(useAlertsStore.getState().history[0].id).toBe("ev-1");
  });
});
