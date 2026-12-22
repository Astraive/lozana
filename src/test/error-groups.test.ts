import { describe, expect, it } from "vitest";
import {
  buildErrorGroupsLql,
  buildSparklineMap,
  buildTrendTimestampBounds,
  normalizeErrorGroupRows,
  normalizeErrorOccurrence,
  resolveEffectiveTriage,
} from "@/lib/errors/error-groups";
import {
  buildErrorGroupsQuery,
  buildErrorGroupSamplesQuery,
  buildErrorTrendsQuery,
} from "@/lib/api/events";

describe("error-groups normalization and regression detection", () => {
  it("normalizes canonical error.* fields and falls back to legacy error_* fields", () => {
    const groups = normalizeErrorGroupRows([
      {
        service: "checkout-api",
        "error.type": "DatabaseTimeoutError",
        "error.code": "ERR_504",
        event_count: 642,
        first_seen: "2026-11-20T01:00:00.000Z",
        last_seen: "2026-11-20T09:00:00.000Z",
      },
      {
        service: "legacy-worker",
        error_type: "LegacyPanic",
        error_code: "PANIC_01",
        count: 15,
        first_seen: "2026-11-20T02:00:00.000Z",
        last_seen: "2026-11-20T04:00:00.000Z",
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      fingerprint: "checkout-api::DatabaseTimeoutError::ERR_504",
      service: "checkout-api",
      error_type: "DatabaseTimeoutError",
      error_code: "ERR_504",
      raw_error_type: "DatabaseTimeoutError",
      raw_error_code: "ERR_504",
      count: 642,
    });
    expect(groups[1]).toMatchObject({
      fingerprint: "legacy-worker::LegacyPanic::PANIC_01",
      error_type: "LegacyPanic",
      error_code: "PANIC_01",
      count: 15,
    });
  });

  it("normalizes canonical and legacy occurrence stack traces and trace_id", () => {
    const canonical = normalizeErrorOccurrence({
      event_id: "e1",
      service: "checkout-api",
      "error.type": "DatabaseTimeoutError",
      "error.code": "ERR_504",
      "error.message": "statement timeout",
      "error.stack": "at orders_repo.go:214",
      trace_id: "tr_1234",
      timestamp: "2026-11-20T09:00:00.000Z",
    });
    expect(canonical.error_message).toBe("statement timeout");
    expect(canonical.error_stack).toBe("at orders_repo.go:214");
    expect(canonical.trace_id).toBe("tr_1234");

    const legacy = normalizeErrorOccurrence({
      service: "legacy-svc",
      error_type: "Boom",
      error_code: "E500",
      error_message: "boom msg",
      error_stack: "legacy stack",
      timestamp: "2026-11-20T09:00:00.000Z",
    });
    expect(legacy.error_type).toBe("Boom");
    expect(legacy.error_code).toBe("E500");
    expect(legacy.error_message).toBe("boom msg");
    expect(legacy.error_stack).toBe("legacy stack");
    expect(legacy.trace_id).toBeNull();
  });

  it("marks resolved groups as regressed when last_seen is newer than resolved_at", () => {
    const regressed = resolveEffectiveTriage(
      {
        fingerprint: "svc::Err::500",
        status: "resolved",
        resolved_at: "2026-11-20T08:00:00.000Z",
        assignee: "@maya",
      },
      "2026-11-20T09:00:00.000Z",
    );
    expect(regressed.status).toBe("unresolved");
    expect(regressed.isRegressed).toBe(true);
    expect(regressed.assignee).toBe("@maya");

    const stillResolved = resolveEffectiveTriage(
      {
        fingerprint: "svc::Err::500",
        status: "resolved",
        resolved_at: "2026-11-20T10:00:00.000Z",
      },
      "2026-11-20T09:00:00.000Z",
    );
    expect(stillResolved.status).toBe("resolved");
    expect(stillResolved.isRegressed).toBe(false);
  });

  it("builds aligned sparkline series across time buckets", () => {
    const map = buildSparklineMap([
      {
        service: "checkout-api",
        "error.type": "Timeout",
        "error.code": "ERR_504",
        bin: "2026-11-20T08:00:00Z",
        event_count: 5,
      },
      {
        service: "checkout-api",
        "error.type": "Timeout",
        "error.code": "ERR_504",
        bin: "2026-11-20T10:00:00Z",
        event_count: 12,
      },
      {
        service: "auth-service",
        "error.type": "AuthErr",
        "error.code": "ERR_401",
        bin: "2026-11-20T09:00:00Z",
        event_count: 3,
      },
    ]);

    expect(map.get("checkout-api::Timeout::ERR_504")).toEqual([5, 0, 12]);
    expect(map.get("auth-service::AuthErr::ERR_401")).toEqual([0, 3, 0]);
  });

  it("derives first_seen and last_seen bounds from non-empty trend buckets", () => {
    const bounds = buildTrendTimestampBounds([
      {
        service: "checkout-api",
        "error.type": "Timeout",
        bin: "2026-11-20T08:00:00Z",
        event_count: 5,
      },
      {
        service: "checkout-api",
        "error.type": "Timeout",
        bin: "2026-11-20T10:00:00Z",
        event_count: 12,
      },
      {
        service: "checkout-api",
        "error.type": "Timeout",
        bin: "2026-11-20T11:00:00Z",
        event_count: 0,
      },
    ]);

    expect(bounds.get("checkout-api::Timeout::ERR_500")).toEqual({
      firstSeen: "2026-11-20T08:00:00Z",
      lastSeen: "2026-11-20T10:00:00Z",
    });
  });

  it("builds safe server-side LQL summarize and sample queries with consistent error.code grouping", () => {
    const groupsQ = buildErrorGroupsQuery({ type: "relative", preset: "24h" });
    expect(groupsQ).toContain(
      "summarize event_count = count() by service, error.type, error.code",
    );
    expect(groupsQ).toContain("where timestamp >= ago(24h)");

    const scopedGroupsLql = buildErrorGroupsLql({
      timeRange: { type: "relative", preset: "6h" },
      service: "checkout-api",
      environment: "prod",
    });
    expect(scopedGroupsLql).toContain(
      "summarize event_count = count() by service, error.type, error.code",
    );
    expect(scopedGroupsLql).toContain('service = "checkout-api"');
    expect(scopedGroupsLql).toContain('environment = "prod"');

    const trendsQ = buildErrorTrendsQuery({
      timeRange: { type: "relative", preset: "24h" },
      service: "checkout-api",
      environment: "prod",
    });
    expect(trendsQ).toContain(
      "summarize event_count = count() by service, error.type, error.code, bin(timestamp, 2h)",
    );
    expect(trendsQ).toContain('service = "checkout-api"');
    expect(trendsQ).toContain('environment = "prod"');
    expect(trendsQ).toContain("sort bin desc");
    expect(trendsQ).not.toContain("take 1000");

    const samplesQ = buildErrorGroupSamplesQuery(
      { service: 'svc"quote', errorType: "TypeError", errorCode: "ERR_500", environment: "staging" },
      { type: "relative", preset: "1h" },
      10,
    );
    expect(samplesQ).toContain('service = "svc\\"quote"');
    expect(samplesQ).toContain('environment = "staging"');
    expect(samplesQ).toContain('error.type = "TypeError"');
    expect(samplesQ).toContain('error.code = "ERR_500"');
    expect(samplesQ).toContain("where timestamp >= ago(1h)");
  });

  it("preserves explicit isempty(error.type) and isempty(error.code) predicates for missing fields", () => {
    const missingBoth = buildErrorGroupSamplesQuery(
      { service: "checkout-api", errorType: null, errorCode: null, environment: "prod" },
      { type: "absolute", from: "2026-11-20T00:00:00.000Z", to: "2026-11-20T12:00:00.000Z" },
      15,
    );
    expect(missingBoth).toContain('service = "checkout-api"');
    expect(missingBoth).toContain('environment = "prod"');
    expect(missingBoth).toContain("isempty(error.type)");
    expect(missingBoth).toContain("isempty(error.code)");
    expect(missingBoth).toContain(
      'where timestamp >= "2026-11-20T00:00:00.000Z" and timestamp <= "2026-11-20T12:00:00.000Z"',
    );
    expect(missingBoth).toContain("take 15");

    const missingCodeOnly = buildErrorGroupSamplesQuery(
      { service: "checkout-api", errorType: "TimeoutError", errorCode: "   " },
      { type: "relative", preset: "24h" },
      10,
    );
    expect(missingCodeOnly).toContain('error.type = "TimeoutError"');
    expect(missingCodeOnly).toContain("isempty(error.code)");
    expect(missingCodeOnly).not.toContain("isempty(error.type)");
  });

  it("keeps same-service/type events with distinct or missing error.code values separate across counts, fingerprints, sparklines, bounds, and samples", () => {
    const groups = normalizeErrorGroupRows([
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": "ERR_502",
        event_count: 14,
      },
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": "ERR_504",
        event_count: 42,
      },
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": null,
        event_count: 7,
      },
    ]);

    expect(groups).toHaveLength(3);
    expect(groups.map((g) => ({ fp: g.fingerprint, count: g.count, rawCode: g.raw_error_code }))).toEqual([
      { fp: "checkout-api::UpstreamError::ERR_504", count: 42, rawCode: "ERR_504" },
      { fp: "checkout-api::UpstreamError::ERR_502", count: 14, rawCode: "ERR_502" },
      { fp: "checkout-api::UpstreamError::ERR_500", count: 7, rawCode: null },
    ]);

    const trendRows = [
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": "ERR_504",
        bin: "2026-11-20T08:00:00Z",
        event_count: 10,
      },
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": "ERR_504",
        bin: "2026-11-20T10:00:00Z",
        event_count: 32,
      },
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": "ERR_502",
        bin: "2026-11-20T09:00:00Z",
        event_count: 14,
      },
      {
        service: "checkout-api",
        "error.type": "UpstreamError",
        "error.code": null,
        bin: "2026-11-20T08:00:00Z",
        event_count: 7,
      },
    ];

    const sparklines = buildSparklineMap(trendRows);
    expect(sparklines.get("checkout-api::UpstreamError::ERR_504")).toEqual([10, 0, 32]);
    expect(sparklines.get("checkout-api::UpstreamError::ERR_502")).toEqual([0, 14, 0]);
    expect(sparklines.get("checkout-api::UpstreamError::ERR_500")).toEqual([7, 0, 0]);

    const bounds = buildTrendTimestampBounds(trendRows);
    expect(bounds.get("checkout-api::UpstreamError::ERR_504")?.lastSeen).toBe("2026-11-20T10:00:00Z");
    expect(bounds.get("checkout-api::UpstreamError::ERR_502")?.lastSeen).toBe("2026-11-20T09:00:00Z");
    expect(bounds.get("checkout-api::UpstreamError::ERR_500")?.lastSeen).toBe("2026-11-20T08:00:00Z");

    const sample504 = buildErrorGroupSamplesQuery({
      service: groups[0].service,
      errorType: groups[0].raw_error_type,
      errorCode: groups[0].raw_error_code,
    });
    const sampleMissing = buildErrorGroupSamplesQuery({
      service: groups[2].service,
      errorType: groups[2].raw_error_type,
      errorCode: groups[2].raw_error_code,
    });
    expect(sample504).toContain('error.code = "ERR_504"');
    expect(sampleMissing).toContain("isempty(error.code)");
  });

  it("handles null and missing error.type with distinct or missing error.code across normalization, sparklines, bounds, and samples", () => {
    const groups = normalizeErrorGroupRows([
      {
        service: "worker-api",
        "error.type": null,
        "error.code": "ERR_503",
        event_count: 11,
      },
      {
        service: "worker-api",
        "error.type": null,
        "error.code": null,
        event_count: 5,
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(
      groups.map((g) => ({
        fp: g.fingerprint,
        rawType: g.raw_error_type,
        rawCode: g.raw_error_code,
        count: g.count,
      })),
    ).toEqual([
      {
        fp: "worker-api::UnhandledException::ERR_503",
        rawType: null,
        rawCode: "ERR_503",
        count: 11,
      },
      {
        fp: "worker-api::UnhandledException::ERR_500",
        rawType: null,
        rawCode: null,
        count: 5,
      },
    ]);

    const trendRows = [
      {
        service: "worker-api",
        "error.type": null,
        "error.code": "ERR_503",
        bin: "2026-11-20T08:00:00Z",
        event_count: 4,
      },
      {
        service: "worker-api",
        "error.type": null,
        "error.code": "ERR_503",
        bin: "2026-11-20T09:00:00Z",
        event_count: 7,
      },
      {
        service: "worker-api",
        "error.type": null,
        "error.code": null,
        bin: "2026-11-20T09:00:00Z",
        event_count: 5,
      },
    ];

    const sparklines = buildSparklineMap(trendRows);
    expect(sparklines.get("worker-api::UnhandledException::ERR_503")).toEqual([4, 7]);
    expect(sparklines.get("worker-api::UnhandledException::ERR_500")).toEqual([0, 5]);

    const bounds = buildTrendTimestampBounds(trendRows);
    expect(bounds.get("worker-api::UnhandledException::ERR_503")).toEqual({
      firstSeen: "2026-11-20T08:00:00Z",
      lastSeen: "2026-11-20T09:00:00Z",
    });
    expect(bounds.get("worker-api::UnhandledException::ERR_500")).toEqual({
      firstSeen: "2026-11-20T09:00:00Z",
      lastSeen: "2026-11-20T09:00:00Z",
    });

    const sampleMissingTypeWithCode = buildErrorGroupSamplesQuery(
      {
        service: groups[0].service,
        errorType: groups[0].raw_error_type,
        errorCode: groups[0].raw_error_code,
        environment: "prod",
      },
      { type: "relative", preset: "6h" },
    );
    expect(sampleMissingTypeWithCode).toContain("isempty(error.type)");
    expect(sampleMissingTypeWithCode).toContain('error.code = "ERR_503"');
    expect(sampleMissingTypeWithCode).toContain('environment = "prod"');
    expect(sampleMissingTypeWithCode).toContain("where timestamp >= ago(6h)");

    const sampleMissingBoth = buildErrorGroupSamplesQuery(
      {
        service: groups[1].service,
        errorType: groups[1].raw_error_type,
        errorCode: groups[1].raw_error_code,
      },
      { type: "relative", preset: "6h" },
    );
    expect(sampleMissingBoth).toContain("isempty(error.type)");
    expect(sampleMissingBoth).toContain("isempty(error.code)");
  });
});
