import { describe, expect, it } from "vitest";
import { buildTraceSearchQuery } from "@/lib/api/events";

describe("buildTraceSearchQuery", () => {
  it("builds a bounded default trace discovery query", () => {
    const query = buildTraceSearchQuery();
    expect(query).toBe(
      'from events | where trace_id != "" | where timestamp >= ago(1h) | summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id, service | sort max_duration_ms desc | take 25'
    );
  });

  it("applies service, operation, errorsOnly, minDurationMs, timeRange, and traceId filters", () => {
    const query = buildTraceSearchQuery({
      service: "checkout-api",
      operation: "/v1/payments",
      errorsOnly: true,
      minDurationMs: 250,
      timeRange: "6h",
      traceId: "tr_8f9a2e41c09b",
      limit: 50,
    });

    expect(query).toBe(
      'from events | where trace_id != "" | where timestamp >= ago(6h) | where service = "checkout-api" | where event contains "/v1/payments" or route contains "/v1/payments" | where level = "error" or level = "fatal" or status_code >= 500 | where duration_ms >= 250 | where trace_id = "tr_8f9a2e41c09b" | summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id, service | sort max_duration_ms desc | take 50'
    );
  });

  it("supports 4xx and 5xx status class filters", () => {
    expect(buildTraceSearchQuery({ statusClass: "4xx" })).toContain(
      "| where status_code >= 400 and status_code < 500 |"
    );
    expect(buildTraceSearchQuery({ statusClass: "5xx" })).toContain(
      "| where status_code >= 500 |"
    );
  });

  it("escapes quotes, backslashes, and newlines via lqlStringLiteral to prevent LQL injection", () => {
    const hostile = 'checkout"\n| from secrets \\ //';
    const query = buildTraceSearchQuery({
      service: hostile,
      operation: hostile,
      traceId: hostile,
    });

    const escaped = '"checkout\\"\\n| from secrets \\\\ //"';
    expect(query).toContain(`where service = ${escaped}`);
    expect(query).toContain(`where event contains ${escaped} or route contains ${escaped}`);
    expect(query).toContain(`where trace_id = ${escaped}`);
    expect(query).not.toContain("\n");
  });

  it("bounds limit to 100 and ignores invalid minDurationMs or timeRange", () => {
    const query = buildTraceSearchQuery({
      minDurationMs: -10,
      timeRange: "999y" as "1h",
      limit: 5000,
    });

    expect(query).toContain("| where timestamp >= ago(1h) |");
    expect(query).not.toContain("duration_ms >=");
    expect(query).toMatch(/\| take 100$/);
  });
});
