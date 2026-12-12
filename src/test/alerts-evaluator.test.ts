import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evaluateMonitor,
  evaluateThreshold,
  extractMonitorMetricValue,
  formatMeasuredValue,
  formatThreshold,
  runWithConcurrency,
} from "@/lib/alerts-evaluator";
import { PRESET_ALERT_MONITORS } from "@/stores/alerts.store";

const { queryLqlEventsMock } = vi.hoisted(() => ({
  queryLqlEventsMock: vi.fn(),
}));

vi.mock("@/lib/api/events", () => ({
  queryLqlEvents: queryLqlEventsMock,
}));

describe("Alerts evaluator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("extracts numeric metrics from aggregate, zero, empty, and raw event results", () => {
    expect(extractMonitorMetricValue({ columns: ["count"], rows: [{ count: 142 }] })).toBe(142);
    expect(extractMonitorMetricValue({ columns: ["count_"], rows: [{ count_: 0 }] })).toBe(0);
    expect(extractMonitorMetricValue({ columns: ["event_count"], rows: [{ event_count: "27" }] })).toBe(27);
    expect(extractMonitorMetricValue({ columns: [], rows: [] })).toBe(0);
    // Raw event rows with no numeric column fall back to row count
    expect(
      extractMonitorMetricValue({
        columns: ["event_id", "service"],
        rows: [
          { event_id: "e1", service: "api" },
          { event_id: "e2", service: "api" },
        ],
      }),
    ).toBe(2);
  });

  it("evaluates all comparison operators accurately", () => {
    expect(evaluateThreshold(101, ">", 100)).toBe(true);
    expect(evaluateThreshold(100, ">", 100)).toBe(false);
    expect(evaluateThreshold(100, ">=", 100)).toBe(true);
    expect(evaluateThreshold(9, "<", 10)).toBe(true);
    expect(evaluateThreshold(10, "<=", 10)).toBe(true);
    expect(evaluateThreshold(5, "=", 5)).toBe(true);
    expect(evaluateThreshold(5, "!=", 4)).toBe(true);
    expect(evaluateThreshold(5, "!=", 5)).toBe(false);
  });

  it("formats thresholds and measured values consistently", () => {
    expect(formatThreshold(">", 100, "1m")).toBe("> 100/min");
    expect(formatThreshold(">", 50, "10m")).toBe("> 50/10min");
    expect(formatThreshold(">", 0, "none")).toBe("> 0");
    expect(formatMeasuredValue(142, "1m")).toBe("142/min");
    expect(formatMeasuredValue(0, "none")).toBe("0");
  });

  it("caps concurrent requests in runWithConcurrency", async () => {
    let active = 0;
    let peak = 0;

    const results = await runWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return item * 2;
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(results).toEqual([2, 4, 6, 8, 10, 12]);
  });

  it("returns breaching, ok, and error states from evaluateMonitor", async () => {
    const monitor = PRESET_ALERT_MONITORS[0]; // High Error Rate (> 100/min)

    queryLqlEventsMock.mockResolvedValueOnce({
      columns: ["count"],
      rows: [{ count: 142 }],
      duration_ms: 18,
    });
    const breaching = await evaluateMonitor(monitor);
    expect(breaching.status).toBe("breaching");
    expect(breaching.value).toBe(142);
    expect(breaching.evaluatedAt).toBeTruthy();

    queryLqlEventsMock.mockResolvedValueOnce({
      columns: ["count"],
      rows: [{ count: 12 }],
      duration_ms: 9,
    });
    const ok = await evaluateMonitor(monitor);
    expect(ok.status).toBe("ok");
    expect(ok.value).toBe(12);

    queryLqlEventsMock.mockRejectedValueOnce(new Error("Collector unreachable"));
    const failed = await evaluateMonitor(monitor);
    expect(failed.status).toBe("error");
    expect(failed.value).toBeNull();
    expect(failed.error).toBe("Collector unreachable");
  });
});
