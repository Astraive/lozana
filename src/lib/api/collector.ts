import { fetchJSON } from "./client";
import type { CollectorHealth, SinkHealth } from "@/types/event";
import type { CollectorSchema } from "@/types/cortex";

interface RawCollectorStatus {
  status?: unknown;
  version?: unknown;
  uptime?: unknown;
  uptime_seconds?: unknown;
  events_ingested?: unknown;
  events_accepted?: unknown;
  events_rejected?: unknown;
  events_dropped?: unknown;
  events_quarantined?: unknown;
  dlq_size?: unknown;
  sinks?: SinkHealth[];
  ingest?: {
    accepted?: unknown;
    rejected?: unknown;
    invalid?: unknown;
    duplicates?: unknown;
  };
  queue?: {
    depth?: unknown;
  };
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function formatUptimeSeconds(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function normalizeCollectorHealth(raw: RawCollectorStatus): CollectorHealth {
  if (!raw || typeof raw !== "object" || typeof raw.status !== "string") {
    throw new Error("Invalid collector /status response: missing status field");
  }

  const hasNestedIngest = typeof raw.ingest === "object" && raw.ingest !== null;
  const hasFlatMetrics = typeof raw.events_ingested === "number" || typeof raw.events_accepted === "number";
  if (!hasNestedIngest && !hasFlatMetrics) {
    throw new Error("Invalid collector /status response: missing ingest metrics");
  }

  const accepted = hasFlatMetrics
    ? asNumber(raw.events_accepted, asNumber(raw.events_ingested, 0))
    : asNumber(raw.ingest?.accepted, 0);
  const rejected = hasFlatMetrics
    ? asNumber(raw.events_rejected, 0)
    : asNumber(raw.ingest?.rejected, 0);
  const invalid = asNumber(raw.ingest?.invalid, 0);
  const ingested = hasFlatMetrics
    ? asNumber(raw.events_ingested, accepted + rejected)
    : accepted + rejected + invalid;

  const uptime =
    typeof raw.uptime === "string"
      ? raw.uptime
      : typeof raw.uptime_seconds === "number" && Number.isFinite(raw.uptime_seconds)
        ? formatUptimeSeconds(raw.uptime_seconds)
        : "0s";

  return {
    status: raw.status,
    version: typeof raw.version === "string" ? raw.version : "unknown",
    uptime,
    events_ingested: ingested,
    events_accepted: accepted,
    events_rejected: rejected,
    events_dropped: asNumber(raw.events_dropped, 0),
    events_quarantined: asNumber(raw.events_quarantined, invalid),
    dlq_size: asNumber(raw.dlq_size, asNumber(raw.queue?.depth, 0)),
    sinks: Array.isArray(raw.sinks) ? raw.sinks : [],
  };
}

export async function getCollectorHealth(): Promise<CollectorHealth> {
  const raw = await fetchJSON<RawCollectorStatus>("/status");
  return normalizeCollectorHealth(raw);
}

export async function getCollectorVersion(): Promise<{ version: string; build: string }> {
  return fetchJSON<{ version: string; build: string }>("/version");
}

export async function getCollectorReady(): Promise<{ ready: boolean }> {
  return fetchJSON<{ ready: boolean }>("/ready");
}

export async function getCollectorSchema(): Promise<CollectorSchema> {
  return fetchJSON<CollectorSchema>("/schema");
}

export async function getCollectorSinks(): Promise<{ sinks: SinkHealth[] }> {
  return fetchJSON<{ sinks: SinkHealth[] }>("/sinks");
}
