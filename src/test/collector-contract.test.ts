import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCollectorHealth,
  getCollectorReady,
  getCollectorSchema,
  getCollectorSinks,
  getCollectorVersion,
} from "@/lib/api/collector";
import * as eventsApi from "@/lib/api/events";
import { ApiError } from "@/lib/api/errors";

function mockJsonResponse(body: unknown, status = 200) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  );
}

describe("Go collector HTTP contract adapters", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("normalizes nested /status payload with uptime_seconds, ingest, queue, and sinks", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/status")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            version: "0.4.2",
            uptime_seconds: 3665,
            reliability_mode: "hybrid",
            ingest: {
              accepted: 120,
              rejected: 5,
              invalid: 2,
              duplicates: 3,
            },
            queue: {
              mode: "hybrid",
              depth: 7,
              spool_bytes: 512,
              queue_bytes: 1024,
            },
            inflight: { requests: 1, events: 4 },
            limits: { max_event_bytes: 65536 },
            sinks: [
              {
                name: "primary",
                status: "healthy",
                circuit_state: "not_configured",
                events_written: 120,
                errors: 0,
              },
              {
                name: "archive",
                status: "down",
                circuit_state: "not_configured",
                // intentionally omit optional numeric counters
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/dlq")) {
        return new Response(
          JSON.stringify({ count: 7, events: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const health = await getCollectorHealth();
    expect(health.status).toBe("ok");
    expect(health.version).toBe("0.4.2");
    expect(health.uptime).toBe("1h 1m 5s");
    expect(health.events_accepted).toBe(120);
    expect(health.events_rejected).toBe(5);
    expect(health.events_quarantined).toBe(2);
    expect(health.events_dropped).toBe(0);
    expect(health.events_ingested).toBe(127);
    expect(health.dlq_size).toBe(7);
    expect(health.sinks).toEqual([
      {
        name: "primary",
        status: "healthy",
        circuit_state: "not_configured",
        events_written: 120,
        errors: 0,
      },
      {
        name: "archive",
        status: "down",
        circuit_state: "not_configured",
      },
    ]);
  });

  it("normalizes /sinks payloads with omitted counters without coercing missing values", async () => {
    globalThis.fetch = mockJsonResponse({
      sinks: [
        { name: "primary", status: "healthy", circuit_state: "not_configured" },
      ],
    });

    const result = await getCollectorSinks();
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toEqual({
      name: "primary",
      status: "healthy",
      circuit_state: "not_configured",
    });
  });

  it("normalizes /version payloads without a build field", async () => {
    globalThis.fetch = mockJsonResponse({
      version: "0.4.2",
      ingest_api_version: "v1",
      schema_version: "v1",
      event_version: "v1",
    });

    const version = await getCollectorVersion();
    expect(version).toEqual({
      version: "0.4.2",
      build: undefined,
      ingest_api_version: "v1",
      schema_version: "v1",
      event_version: "v1",
    });
  });

  it("normalizes /ready string status for both ready (200) and not_ready (503)", async () => {
    globalThis.fetch = mockJsonResponse({ status: "ready" }, 200);
    await expect(getCollectorReady()).resolves.toEqual({
      ready: true,
      status: "ready",
    });

    globalThis.fetch = mockJsonResponse({ status: "not_ready" }, 503);
    await expect(getCollectorReady()).resolves.toEqual({
      ready: false,
      status: "not_ready",
    });
  });

  it("normalizes /schema payload from Go collector registry entries", async () => {
    globalThis.fetch = mockJsonResponse({
      mode: "enforce",
      schema_version: "v2",
      event_version: "v1",
      registry: [
        {
          SchemaVersion: "v2",
          EventVersion: "v1",
          RequiredFields: ["event_id", "timestamp", "service"],
        },
      ],
      quarantine_path: "/var/lib/loza/quarantine.ndjson",
    });

    const schema = await getCollectorSchema();
    expect(schema.mode).toBe("enforce");
    expect(schema.schema_version).toBe("v2");
    expect(schema.event_version).toBe("v1");
    expect(schema.quarantine_path).toBe("/var/lib/loza/quarantine.ndjson");
    expect(schema.registry).toEqual([
      {
        schema_version: "v2",
        event_version: "v1",
        required_fields: ["event_id", "timestamp", "service"],
      },
    ]);
    expect(schema.fields.map((f) => f.name)).toEqual([
      "event_id",
      "timestamp",
      "service",
    ]);
  });

  it("parses structured unhealthy JSON from both HTTP 200 and HTTP 503 in testDatabaseConnection", async () => {
    const payload = {
      connection: "primary",
      backend: "duckdb",
      healthy: false,
      duration_ms: 14,
      error: "connection_test_failed",
    };

    globalThis.fetch = mockJsonResponse(payload, 200);
    await expect(eventsApi.testDatabaseConnection("primary")).resolves.toEqual(payload);

    globalThis.fetch = mockJsonResponse(payload, 503);
    await expect(eventsApi.testDatabaseConnection("primary")).resolves.toEqual(payload);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("Service Unavailable", { status: 503 })
    );
    await expect(eventsApi.testDatabaseConnection("primary")).rejects.toBeInstanceOf(ApiError);
  });

  it("does not expose a raw-SQL queryEvents helper that posts to /query", () => {
    expect("queryEvents" in eventsApi).toBe(false);
  });
});
