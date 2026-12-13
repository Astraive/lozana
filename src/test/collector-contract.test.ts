import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCollectorHealth,
  getCollectorReady,
  getCollectorSchema,
  getCollectorSinks,
  getCollectorVersion,
} from "@/lib/api/collector";
import * as eventsApi from "@/lib/api/events";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("collector API contract adapters", () => {
  it("normalizes Go collector /status nested payload including sinks and omitted optional counters", async () => {
    const fixture = {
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
        depth: 4,
        spool_bytes: 2048,
        queue_bytes: 512,
      },
      inflight: {
        requests: 1,
        events: 10,
      },
      limits: {
        max_event_bytes: 65536,
      },
      sinks: [
        {
          name: "primary",
          status: "healthy",
          circuit_state: "not_configured",
          events_written: 120,
          errors: 0,
        },
        {
          // Older collector sink without counters
          name: "archive",
          status: "down",
          circuit_state: "not_configured",
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/status")) {
        return jsonResponse(fixture);
      }
      return jsonResponse({ error: "not_found" }, 404);
    });

    const health = await getCollectorHealth();
    expect(health).toEqual({
      status: "ok",
      version: "0.4.2",
      uptime: "1h 1m 5s",
      events_ingested: 127,
      events_accepted: 120,
      events_rejected: 5,
      events_dropped: 0,
      events_quarantined: 2,
      dlq_size: 0,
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
        },
      ],
    });
  });

  it("normalizes /sinks when counters are omitted", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        sinks: [
          { name: "primary", status: "healthy", circuit_state: "not_configured" },
        ],
      }),
    );

    const result = await getCollectorSinks();
    expect(result.sinks).toEqual([
      {
        name: "primary",
        status: "healthy",
        circuit_state: "not_configured",
      },
    ]);
  });

  it("normalizes /version when build is omitted by Go collector", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        version: "0.4.2",
        ingest_api_version: "v1",
        schema_version: "v1",
        event_version: "v1",
      }),
    );

    const version = await getCollectorVersion();
    expect(version).toEqual({
      version: "0.4.2",
      ingest_api_version: "v1",
      schema_version: "v1",
      event_version: "v1",
    });
    expect(version.build).toBeUndefined();
  });

  it("normalizes /ready string status for both HTTP 200 ready and HTTP 503 not_ready", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(jsonResponse({ status: "ready" }, 200));
    expect(await getCollectorReady()).toEqual({ ready: true, status: "ready" });

    fetchSpy.mockResolvedValueOnce(jsonResponse({ status: "not_ready" }, 503));
    expect(await getCollectorReady()).toEqual({ ready: false, status: "not_ready" });
  });

  it("normalizes Go collector /schema registry payload into CollectorSchema", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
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
      }),
    );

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
    expect(schema.custom_attributes).toEqual([]);
  });

  it("parses structured JSON from both HTTP 200 and legacy HTTP 503 database test responses", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          connection: "primary",
          backend: "duckdb",
          healthy: false,
          duration_ms: 14,
          error: "connection_test_failed",
        },
        200,
      ),
    );
    expect(await eventsApi.testDatabaseConnection("primary")).toEqual({
      connection: "primary",
      backend: "duckdb",
      healthy: false,
      duration_ms: 14,
      error: "connection_test_failed",
    });

    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          connection: "analytics",
          backend: "postgres",
          healthy: false,
          duration_ms: 28,
          error: "connection_test_failed",
        },
        503,
      ),
    );
    expect(await eventsApi.testDatabaseConnection("analytics")).toEqual({
      connection: "analytics",
      backend: "postgres",
      healthy: false,
      duration_ms: 28,
      error: "connection_test_failed",
    });
  });

  it("does not expose the deprecated raw-SQL queryEvents helper", () => {
    expect("queryEvents" in eventsApi).toBe(false);
  });
});
