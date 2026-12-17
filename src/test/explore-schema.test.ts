import { describe, expect, it } from "vitest";
import {
  MAX_CHART_SERIES,
  analyzeQueryResultSchema,
  buildExploreBarData,
  buildExplorePieData,
  buildExploreTimeSeriesData,
  getDefaultChartConfig,
  getExploreViewAvailability,
  reconcileChartConfig,
  toFiniteNumber,
} from "@/lib/explore-schema";
import { resolveMetricValue } from "@/lib/timeseries-data";

describe("result schema classification and view gating", () => {
  it("classifies raw event rows and disables all chart views with descriptive reasons", () => {
    const columns = [
      "event_id",
      "timestamp",
      "service",
      "level",
      "event",
      "kind",
      "outcome",
      "duration_ms",
      "status_code",
    ];
    const rows = [
      {
        event_id: "evt-1",
        timestamp: "2026-12-11T14:00:00Z",
        service: "checkout",
        level: "info",
        event: "http.request",
        kind: "event",
        outcome: "success",
        duration_ms: 42,
        status_code: 200,
      },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.isRawEvents).toBe(true);

    const availability = getExploreViewAvailability(schema);
    expect(availability.table.enabled).toBe(true);
    expect(availability.json.enabled).toBe(true);
    expect(availability.timeseries.enabled).toBe(false);
    expect(availability.bar.enabled).toBe(false);
    expect(availability.pie.enabled).toBe(false);
    expect(availability.timeseries.reason).toContain("summarize");
    expect(availability.bar.reason).toContain("summarize");
    expect(availability.pie.reason).toContain("summarize");
  });

  it("classifies latency-timeseries preset and gates Bar and Pie", () => {
    const columns = ["bin", "p50_duration_ms", "p95_duration_ms", "p99_duration_ms"];
    const rows = [
      { bin: "2026-12-11T14:00:00Z", p50_duration_ms: 92, p95_duration_ms: 210, p99_duration_ms: 315 },
      { bin: "2026-12-11T14:05:00Z", p50_duration_ms: 105, p95_duration_ms: 240, p99_duration_ms: 360 },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.isRawEvents).toBe(false);
    expect(schema.temporalColumns).toEqual(["bin"]);
    expect(schema.numericColumns).toEqual(["p50_duration_ms", "p95_duration_ms", "p99_duration_ms"]);
    expect(schema.categoricalColumns).toEqual([]);

    const availability = getExploreViewAvailability(schema);
    expect(availability.timeseries.enabled).toBe(true);
    expect(availability.bar.enabled).toBe(false);
    expect(availability.bar.reason).toBe("Requires a categorical column");
    expect(availability.pie.enabled).toBe(false);
    expect(availability.pie.reason).toBe("Requires a categorical column");

    const defaults = getDefaultChartConfig(schema);
    expect(defaults.timeseries).toEqual({
      xField: "bin",
      yFields: ["p50_duration_ms", "p95_duration_ms", "p99_duration_ms"],
      seriesField: "",
    });
  });

  it("classifies http-status-breakdown preset with status_code as categorical series", () => {
    const columns = ["status_code", "bin", "event_count"];
    const rows = [
      { status_code: 200, bin: "2026-12-11T14:00:00Z", event_count: 120 },
      { status_code: 404, bin: "2026-12-11T14:00:00Z", event_count: 4 },
      { status_code: 500, bin: "2026-12-11T14:00:00Z", event_count: 0 },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.isRawEvents).toBe(false);
    expect(schema.temporalColumns).toEqual(["bin"]);
    expect(schema.categoricalColumns).toEqual(["status_code"]);
    expect(schema.numericColumns).toEqual(["event_count"]);

    const defaults = getDefaultChartConfig(schema);
    expect(defaults.timeseries).toEqual({
      xField: "bin",
      yFields: ["event_count"],
      seriesField: "status_code",
    });
  });

  it("classifies slow-endpoints preset and enables Bar and Pie while disabling Time Series", () => {
    const columns = ["route", "event_count", "p50_duration_ms", "p95_duration_ms", "p99_duration_ms"];
    const rows = [
      { route: "/api/checkout", event_count: 400, p50_duration_ms: 45, p95_duration_ms: 190, p99_duration_ms: 420 },
      { route: "/api/search", event_count: 900, p50_duration_ms: 20, p95_duration_ms: 85, p99_duration_ms: 150 },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.isRawEvents).toBe(false);
    expect(schema.temporalColumns).toEqual([]);
    expect(schema.categoricalColumns).toEqual(["route"]);
    expect(schema.numericColumns).toEqual([
      "event_count",
      "p50_duration_ms",
      "p95_duration_ms",
      "p99_duration_ms",
    ]);

    const availability = getExploreViewAvailability(schema);
    expect(availability.timeseries.enabled).toBe(false);
    expect(availability.bar.enabled).toBe(true);
    expect(availability.pie.enabled).toBe(true);

    const defaults = getDefaultChartConfig(schema);
    expect(defaults.bar).toEqual({ xField: "route", yFields: ["event_count"] });
    expect(defaults.pie).toEqual({ categoryField: "route", valueField: "event_count", topN: 8 });
  });

  it("classifies active-traces preset as aggregated (not raw events)", () => {
    const columns = ["trace_id", "event_count", "max_duration_ms"];
    const rows = [
      { trace_id: "tr-001", event_count: 12, max_duration_ms: 540 },
      { trace_id: "tr-002", event_count: 8, max_duration_ms: 320 },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.isRawEvents).toBe(false);
    expect(schema.categoricalColumns).toEqual(["trace_id"]);
    expect(schema.numericColumns).toEqual(["event_count", "max_duration_ms"]);
    expect(getExploreViewAvailability(schema).bar.enabled).toBe(true);
  });

  it("disables Pie when all numeric columns contain negative values", () => {
    const columns = ["service", "delta_ms"];
    const rows = [
      { service: "api", delta_ms: -12 },
      { service: "worker", delta_ms: 5 },
    ];

    const schema = analyzeQueryResultSchema(columns, rows);
    expect(schema.numericColumns).toEqual(["delta_ms"]);
    expect(schema.nonNegativeNumericColumns).toEqual([]);

    const availability = getExploreViewAvailability(schema);
    expect(availability.bar.enabled).toBe(true);
    expect(availability.pie.enabled).toBe(false);
    expect(availability.pie.reason).toContain("non-negative");
  });
});

describe("zero preservation and unaliased LQL aggregate resolution", () => {
  it("resolves unaliased LQL aggregate columns and preserves zero values", () => {
    expect(resolveMetricValue({ bin: "14:00", sum: 0 })).toBe(0);
    expect(resolveMetricValue({ bin: "14:00", sum: 128 })).toBe(128);
    expect(resolveMetricValue({ bin: "14:00", avg: 14.5 })).toBe(14.5);
    expect(resolveMetricValue({ bin: "14:00", min: 2 })).toBe(2);
    expect(resolveMetricValue({ bin: "14:00", max: 99 })).toBe(99);
    expect(resolveMetricValue({ bin: "14:00", p50_duration_ms: 12.3 })).toBe(12.3);
    expect(resolveMetricValue({ bin: "14:00", dcount_service: 4 })).toBe(4);
    expect(resolveMetricValue({ bin: "14:00", percentile_90_duration_ms: 88 })).toBe(88);
    expect(toFiniteNumber("")).toBeUndefined();
    expect(toFiniteNumber("   ")).toBeUndefined();
    expect(toFiniteNumber(0)).toBe(0);
    expect(toFiniteNumber("0")).toBe(0);
  });

  it("preserves explicit zeros in bar and pie builders without fabricating 1", () => {
    const rows = [
      { service: "api", dcount_service: 0 },
      { service: "web", dcount_service: 5 },
      { service: "missing", dcount_service: null },
    ];

    const bar = buildExploreBarData(rows, { xField: "service", yFields: ["dcount_service"] });
    expect(bar.data).toEqual([
      { service: "api", dcount_service: 0 },
      { service: "web", dcount_service: 5 },
    ]);

    const pie = buildExplorePieData(rows, {
      categoryField: "service",
      valueField: "dcount_service",
      topN: 8,
    });
    expect(pie.data).toEqual([
      { name: "web", value: 5 },
      { name: "api", value: 0 },
    ]);
  });
});

describe("time-series pivoting, series capping, and pie top-N slicing", () => {
  it("pivots grouped time-series rows by timestamp and series key", () => {
    const rows = [
      { bin: "14:00", status_code: 200, event_count: 100 },
      { bin: "14:00", status_code: 404, event_count: 5 },
      { bin: "14:00", status_code: 500, event_count: 0 },
      { bin: "14:05", status_code: 200, event_count: 120 },
      { bin: "14:05", status_code: 500, event_count: 3 },
    ];

    const result = buildExploreTimeSeriesData(rows, {
      xField: "bin",
      yFields: ["event_count"],
      seriesField: "status_code",
    });

    expect(result.series.map((s) => s.key)).toEqual(["200", "404", "500"]);
    expect(result.truncatedSeriesCount).toBe(0);
    expect(result.data).toEqual([
      { bin: "14:00", "200": 100, "404": 5, "500": 0 },
      { bin: "14:05", "200": 120, "500": 3 },
    ]);
  });

  it("caps high-cardinality series at MAX_CHART_SERIES (10) and reports overflow", () => {
    const rows = Array.from({ length: 15 }, (_, idx) => ({
      bin: "14:00",
      trace_id: `trace-${idx + 1}`,
      event_count: (idx + 1) * 10,
    }));

    const result = buildExploreTimeSeriesData(rows, {
      xField: "bin",
      yFields: ["event_count"],
      seriesField: "trace_id",
    });

    expect(result.series).toHaveLength(MAX_CHART_SERIES);
    expect(result.totalSeriesCount).toBe(15);
    expect(result.truncatedSeriesCount).toBe(5);
    // Top 10 by magnitude should include trace-15 first and exclude trace-1..trace-5
    expect(result.series[0].key).toBe("trace-15");
    expect(result.series.some((s) => s.key === "trace-1")).toBe(false);
  });

  it("slices pie categories to topN and aggregates remaining into Other", () => {
    const rows = Array.from({ length: 12 }, (_, idx) => ({
      route: `/r/${idx + 1}`,
      event_count: 100 - idx * 5,
    }));

    const result = buildExplorePieData(rows, {
      categoryField: "route",
      valueField: "event_count",
      topN: 5,
    });

    expect(result.data).toHaveLength(6);
    expect(result.data[5].name).toBe("Other");
    expect(result.otherCount).toBe(7);
    const expectedOther = rows.slice(5).reduce((sum, r) => sum + r.event_count, 0);
    expect(result.data[5].value).toBe(expectedOther);
  });
});

describe("selector reconciliation on schema change", () => {
  it("preserves user selections when schema signature is unchanged and resets when columns change", () => {
    const slowSchema = analyzeQueryResultSchema(
      ["route", "event_count", "p95_duration_ms", "p99_duration_ms"],
      [{ route: "/checkout", event_count: 10, p95_duration_ms: 120, p99_duration_ms: 250 }]
    );

    const customConfig = {
      ...getDefaultChartConfig(slowSchema),
      bar: { xField: "route", yFields: ["p95_duration_ms", "p99_duration_ms"] },
    };

    // Same columns -> preserve custom selection
    const kept = reconcileChartConfig(customConfig, slowSchema.signature, slowSchema);
    expect(kept.bar.yFields).toEqual(["p95_duration_ms", "p99_duration_ms"]);

    // New columns -> reset stale selection to analyzer defaults
    const errSchema = analyzeQueryResultSchema(
      ["service", "event_count"],
      [{ service: "api", event_count: 7 }]
    );
    const reset = reconcileChartConfig(customConfig, slowSchema.signature, errSchema);
    expect(reset.bar).toEqual({ xField: "service", yFields: ["event_count"] });
  });
});
