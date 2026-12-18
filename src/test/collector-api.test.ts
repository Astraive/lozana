import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";

const mocks = vi.hoisted(() => ({
  fetchJSON: vi.fn(),
  postJSON: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  fetchJSON: mocks.fetchJSON,
  postJSON: mocks.postJSON,
}));

import { getCollectorHealth, getCollectorReady } from "@/lib/api/collector";
import { getErrorSummary } from "@/lib/api/events";

beforeEach(() => {
  mocks.fetchJSON.mockReset();
  mocks.postJSON.mockReset();
});

describe("Collector API contract normalization", () => {
  it("normalizes nested /status, /sinks, and /dlq payloads into CollectorHealth", async () => {
    mocks.fetchJSON.mockImplementation(async (path: string) => {
      if (path === "/status") {
        return {
          status: "ok",
          version: "0.4.0",
          uptime_seconds: 3665,
          ingest: {
            accepted: 120,
            rejected: 5,
            invalid: 3,
            duplicates: 2,
          },
          queue: {
            mode: "memory",
            depth: 0,
            spool_bytes: 0,
            queue_bytes: 0,
          },
        };
      }
      if (path === "/sinks") {
        return {
          sinks: [
            {
              name: "duckdb",
              status: "healthy",
              circuit_state: "not_configured",
            },
          ],
        };
      }
      if (path === "/dlq") {
        return {
          events: [{ event_id: "evt_1" }, { event_id: "evt_2" }],
          count: 2,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const health = await getCollectorHealth();

    expect(health).toEqual({
      status: "ok",
      version: "0.4.0",
      uptime: "1h 1m 5s",
      events_ingested: 128,
      events_accepted: 120,
      events_rejected: 5,
      events_dropped: 0,
      events_quarantined: 3,
      dlq_size: 2,
      sinks: [
        {
          name: "duckdb",
          status: "healthy",
          circuit_state: "not_configured",
        },
      ],
    });
  });

  it("falls back to dlq_size 0 and empty sinks when /dlq returns 500 and /sinks fails", async () => {
    mocks.fetchJSON.mockImplementation(async (path: string) => {
      if (path === "/status") {
        return {
          status: "ok",
          version: "0.4.0",
          uptime_seconds: 42,
          ingest: { accepted: 10, rejected: 0, invalid: 1 },
        };
      }
      if (path === "/dlq") {
        throw new ApiError("Internal Server Error", 500, '{"events":[],"error":"dlq disabled"}');
      }
      if (path === "/sinks") {
        throw new ApiError("Service Unavailable", 503, '{"error":"sinks_unavailable"}');
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const health = await getCollectorHealth();

    expect(health.status).toBe("ok");
    expect(health.events_ingested).toBe(11);
    expect(health.events_accepted).toBe(10);
    expect(health.events_quarantined).toBe(1);
    expect(health.dlq_size).toBe(0);
    expect(health.sinks).toEqual([]);
  });

  it("propagates errors when /status itself fails", async () => {
    mocks.fetchJSON.mockImplementation(async (path: string) => {
      if (path === "/status") {
        throw new ApiError("Bad Gateway", 502, "Bad Gateway");
      }
      return {};
    });

    await expect(getCollectorHealth()).rejects.toThrow(ApiError);
  });

  it("parses { status } from /ready for ready, not_ready, and 503 responses", async () => {
    mocks.fetchJSON.mockResolvedValueOnce({ status: "ready" });
    await expect(getCollectorReady()).resolves.toEqual({ status: "ready", ready: true });

    mocks.fetchJSON.mockResolvedValueOnce({ status: "not_ready" });
    await expect(getCollectorReady()).resolves.toEqual({ status: "not_ready", ready: false });

    mocks.fetchJSON.mockRejectedValueOnce(
      new ApiError("Service Unavailable", 503, JSON.stringify({ status: "not_ready" })),
    );
    await expect(getCollectorReady()).resolves.toEqual({ status: "not_ready", ready: false });
  });

  it("queries error and fatal event count via LQL in getErrorSummary", async () => {
    mocks.postJSON.mockResolvedValueOnce({
      columns: ["event_count"],
      rows: [{ event_count: 14 }],
    });

    const result = await getErrorSummary();

    expect(mocks.postJSON).toHaveBeenCalledWith("/lql/query", {
      query: 'from events | where level = "error" or level = "fatal" | summarize event_count = count()',
      parameters: {},
      limit: 1,
    });
    expect(result.rows).toEqual([{ event_count: 14 }]);
  });

  it("scopes getErrorSummary by timeRange when provided", async () => {
    mocks.postJSON.mockResolvedValueOnce({
      columns: ["event_count"],
      rows: [{ event_count: 42 }],
    });

    const result = await getErrorSummary({ type: "relative", preset: "24h" });

    expect(mocks.postJSON).toHaveBeenCalledWith("/lql/query", {
      query:
        'from events | where timestamp >= ago(24h) | where level = "error" or level = "fatal" | summarize event_count = count()',
      parameters: {},
      limit: 1,
    });
    expect(result.rows).toEqual([{ event_count: 42 }]);
  });
});
