// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PRESET_ALERT_MONITORS, useAlertsStore } from "@/stores/alerts.store";

describe("Alerts store", () => {
  beforeEach(() => {
    localStorage.clear();
    useAlertsStore.setState({ monitors: PRESET_ALERT_MONITORS });
  });

  afterEach(() => {
    localStorage.clear();
    useAlertsStore.setState({ monitors: PRESET_ALERT_MONITORS });
  });

  it("seeds with the four preset LQL monitors", () => {
    const { monitors } = useAlertsStore.getState();
    expect(monitors).toHaveLength(4);
    expect(monitors.map((m) => m.name)).toEqual([
      "High Error Rate",
      "Payment Failures",
      "Slow Requests",
      "Collector Drops",
    ]);
  });

  it("creates, updates, duplicates, toggles, and deletes custom monitors", () => {
    const id = useAlertsStore.getState().addMonitor({
      name: "Checkout Latency",
      description: "Tracks slow checkout calls",
      query: 'from events | where service = "checkout" and duration_ms > 2000 | summarize count()',
      operator: ">=",
      threshold: 25,
      window: "5m",
      severity: "critical",
    });

    expect(useAlertsStore.getState().monitors).toHaveLength(5);
    const created = useAlertsStore.getState().monitors.find((m) => m.id === id);
    expect(created).toBeDefined();
    expect(created?.name).toBe("Checkout Latency");
    expect(created?.threshold).toBe(25);
    expect(created?.enabled).toBe(true);

    // Persisted to localStorage
    const persistedRaw = localStorage.getItem("loza-alerts-store");
    expect(persistedRaw).toContain("Checkout Latency");

    // Update
    useAlertsStore.getState().updateMonitor(id, {
      name: "Checkout p95 Latency",
      threshold: 40,
      severity: "warning",
    });
    const updated = useAlertsStore.getState().monitors.find((m) => m.id === id);
    expect(updated?.name).toBe("Checkout p95 Latency");
    expect(updated?.threshold).toBe(40);
    expect(updated?.severity).toBe("warning");

    // Duplicate
    const copyId = useAlertsStore.getState().duplicateMonitor(id);
    expect(copyId).toBeTruthy();
    const copy = useAlertsStore.getState().monitors.find((m) => m.id === copyId);
    expect(copy?.name).toBe("Checkout p95 Latency (Copy)");
    expect(copy?.query).toBe(updated?.query);

    // Toggle
    useAlertsStore.getState().toggleMonitor(id);
    expect(useAlertsStore.getState().monitors.find((m) => m.id === id)?.enabled).toBe(false);
    useAlertsStore.getState().toggleMonitor(id);
    expect(useAlertsStore.getState().monitors.find((m) => m.id === id)?.enabled).toBe(true);

    // Delete
    useAlertsStore.getState().deleteMonitor(id);
    useAlertsStore.getState().deleteMonitor(copyId);
    expect(useAlertsStore.getState().monitors).toHaveLength(4);
  });
});
