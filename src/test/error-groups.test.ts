import { describe, expect, it } from "vitest";
import {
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

  it("builds safe server-side LQL summarize and sample queries", () => {
    const groupsQ = buildErrorGroupsQuery({ type: "relative", preset: "24h" }, 200);
    expect(groupsQ).toContain(
      "summarize event_count = count() by service, error.type",
    );
    expect(groupsQ).toContain("where timestamp >= ago(24h)");

    const trendsQ = buildErrorTrendsQuery({ type: "relative", preset: "24h" });
    expect(trendsQ).toContain(
      "summarize event_count = count() by service, error.type, bin(timestamp, 2h)",
    );

    const samplesQ = buildErrorGroupSamplesQuery(
      { service: 'svc"quote', errorType: "TypeError", errorCode: "ERR_500" },
      { type: "relative", preset: "1h" },
      10,
    );
    expect(samplesQ).toContain('service = "svc\\"quote"');
    expect(samplesQ).toContain('error.type = "TypeError"');
    expect(samplesQ).toContain('error.code = "ERR_500"');
  });
});
