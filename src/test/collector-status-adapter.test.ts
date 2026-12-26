import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchJSONMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  fetchJSON: fetchJSONMock,
}));

import {
  formatUptime,
  getCollectorHealth,
  getCollectorReady,
  getCollectorVersion,
  normalizeCollectorHealth,
  normalizeCollectorReady,
  normalizeCollectorVersion,
} from "@/lib/api/collector";

beforeEach(() => {
  fetchJSONMock.mockReset();
});

describe("Collector status adapter", () => {
  it("adapts nested /status payloads from Collector control_handlers.go", async () => {
    fetchJSONMock.mockImplementation(async (path: string) => {
      if (path === "/status") {
        return {
          status: "ok",
          version: "1.4.2",
          uptime_seconds: 4 * 86_400 + 12 * 3_600,
          reliability_mode: "spool",
          ingest: {
            accepted: 141_204,
            rejected: 1_200,
            invalid: 486,
            duplicates: 0,
          },
          queue: {
            mode: "spool",
            depth: 18,
            spool_bytes: 4096,
            queue_bytes: 8192,
          },
          sinks: [
            {
              name: "duckdb-primary",
              status: "healthy",
              circuit_state: "not_configured",
              events_written: 141_204,
              errors: 0,
            },
          ],
        };
      }
      return {};
    });

    const health = await getCollectorHealth();

    expect(fetchJSONMock).toHaveBeenCalledWith("/status", undefined);
    expect(health).toEqual({
      status: "ok",
      version: "1.4.2",
      uptime: "4d 12h",
      events_ingested: 142_890,
      events_accepted: 141_204,
      events_rejected: 1_200,
      events_dropped: 0,
      events_quarantined: 486,
      dlq_size: null,
      sinks: [
        {
          name: "duckdb-primary",
          status: "healthy",
          circuit_state: "not_configured",
          events_written: 141_204,
          errors: 0,
        },
      ],
    });
  });

  it("maps omitted quarantined and dlq fields to null in normalizeCollectorHealth", () => {
    const health = normalizeCollectorHealth({
      status: "ok",
      version: "1.4.2",
      uptime_seconds: 95,
      ingest: {
        accepted: 100,
        rejected: 5,
      },
    });

    expect(health.events_ingested).toBe(105);
    expect(health.events_accepted).toBe(100);
    expect(health.events_rejected).toBe(5);
    expect(health.uptime).toBe("1m 35s");
    expect(health.events_quarantined).toBeNull();
    expect(health.dlq_size).toBeNull();
  });

  it("preserves backward compatibility with legacy flat /status payloads", () => {
    const health = normalizeCollectorHealth({
      status: "ok",
      version: "0.9.0",
      uptime: "3h 20m",
      events_ingested: 500,
      events_accepted: 480,
      events_rejected: 20,
      events_dropped: 2,
      events_quarantined: 0,
      dlq_size: 4,
      sinks: [{ name: "local", status: "ok", events_written: 480, errors: 0 }],
    });

    expect(health).toEqual({
      status: "ok",
      version: "0.9.0",
      uptime: "3h 20m",
      events_ingested: 500,
      events_accepted: 480,
      events_rejected: 20,
      events_dropped: 2,
      events_quarantined: 0,
      dlq_size: 4,
      sinks: [{ name: "local", status: "ok", events_written: 480, errors: 0 }],
    });
  });

  it("formats uptime_seconds cleanly across scales", () => {
    expect(formatUptime(0)).toBe("0s");
    expect(formatUptime(45)).toBe("45s");
    expect(formatUptime(120)).toBe("2m");
    expect(formatUptime(125)).toBe("2m 5s");
    expect(formatUptime(3_600)).toBe("1h");
    expect(formatUptime(3_660)).toBe("1h 1m");
    expect(formatUptime(3_665)).toBe("1h 1m 5s");
    expect(formatUptime(86_400)).toBe("1d");
    expect(formatUptime(4 * 86_400 + 12 * 3_600)).toBe("4d 12h");
  });
});

describe("Collector /version adapter", () => {
  it("normalizes Collector /version responses with ingest_api_version and schema_version", async () => {
    fetchJSONMock.mockResolvedValueOnce({
      version: "1.4.2",
      ingest_api_version: "v1",
      schema_version: "1.0",
      event_version: "1.0",
    });

    const version = await getCollectorVersion();

    expect(fetchJSONMock).toHaveBeenCalledWith("/version", undefined);
    expect(version).toEqual({
      version: "1.4.2",
      ingest_api_version: "v1",
      schema_version: "1.0",
      event_version: "1.0",
    });
  });

  it("preserves optional build from legacy /version responses", () => {
    expect(normalizeCollectorVersion({ version: "1.0.0", build: "abc123" })).toEqual({
      version: "1.0.0",
      build: "abc123",
    });
  });
});

describe("Collector /ready adapter", () => {
  it("maps status === 'ready' to ready: true and other statuses to ready: false", async () => {
    fetchJSONMock.mockResolvedValueOnce({ status: "ready" });
    expect(await getCollectorReady()).toEqual({ ready: true, status: "ready" });

    fetchJSONMock.mockResolvedValueOnce({ status: "not_ready" });
    expect(await getCollectorReady()).toEqual({ ready: false, status: "not_ready" });
  });

  it("preserves legacy boolean ready payloads", () => {
    expect(normalizeCollectorReady({ ready: true })).toEqual({ ready: true });
    expect(normalizeCollectorReady({ ready: false })).toEqual({ ready: false });
  });
});
