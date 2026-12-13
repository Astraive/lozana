import { fetchJSON } from "./client";
import { ApiError } from "./errors";
import type { CollectorHealth, SinkHealth } from "@/types/event";
import type { CollectorSchema } from "@/types/cortex";

interface RawCollectorStatus {
  status?: string;
  version?: string;
  uptime?: string;
  uptime_seconds?: number;
  ingest?: {
    accepted?: number;
    rejected?: number;
    invalid?: number;
    duplicates?: number;
  };
  events_ingested?: number;
  events_accepted?: number;
  events_rejected?: number;
  events_dropped?: number;
  events_quarantined?: number;
  dlq_size?: number;
  sinks?: SinkHealth[];
}

interface RawDlqResponse {
  count?: number;
  events?: unknown[];
}

export interface CollectorReadyStatus {
  status: string;
  ready: boolean;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function formatUptimeSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const secs = total % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return parts.join(" ");
}

export async function getCollectorHealth(signal?: AbortSignal): Promise<CollectorHealth> {
  const init = signal ? { signal } : undefined;
  const [statusRaw, sinksRes, dlqRes] = await Promise.all([
    fetchJSON<RawCollectorStatus>("/status", init),
    fetchJSON<{ sinks?: SinkHealth[] }>("/sinks", init).catch(() => null),
    fetchJSON<RawDlqResponse>("/dlq", init).catch(() => null),
  ]);

  const accepted = asFiniteNumber(statusRaw.ingest?.accepted) ?? asFiniteNumber(statusRaw.events_accepted) ?? 0;
  const rejected = asFiniteNumber(statusRaw.ingest?.rejected) ?? asFiniteNumber(statusRaw.events_rejected) ?? 0;
  const invalid = asFiniteNumber(statusRaw.ingest?.invalid) ?? asFiniteNumber(statusRaw.events_quarantined) ?? 0;
  const ingested = asFiniteNumber(statusRaw.events_ingested) ?? accepted + rejected + invalid;
  const dropped = asFiniteNumber(statusRaw.events_dropped) ?? 0;

  const uptimeSeconds = asFiniteNumber(statusRaw.uptime_seconds);
  const uptime =
    typeof statusRaw.uptime === "string"
      ? statusRaw.uptime
      : uptimeSeconds != null
        ? formatUptimeSeconds(uptimeSeconds)
        : "";

  const sinks = Array.isArray(sinksRes?.sinks)
    ? sinksRes.sinks
    : Array.isArray(statusRaw.sinks)
      ? statusRaw.sinks
      : [];

  const dlqSize =
    asFiniteNumber(dlqRes?.count) ??
    (Array.isArray(dlqRes?.events) ? dlqRes.events.length : undefined) ??
    asFiniteNumber(statusRaw.dlq_size) ??
    0;

  return {
    status: statusRaw.status ?? "unknown",
    version: statusRaw.version ?? "",
    uptime,
    events_ingested: ingested,
    events_accepted: accepted,
    events_rejected: rejected,
    events_dropped: dropped,
    events_quarantined: invalid,
    dlq_size: dlqSize,
    sinks,
  };
}

export async function getCollectorVersion(signal?: AbortSignal): Promise<{ version: string; build: string }> {
  return fetchJSON<{ version: string; build: string }>("/version", signal ? { signal } : undefined);
}

function normalizeReadyPayload(raw: { status?: string; ready?: boolean }): CollectorReadyStatus {
  if (typeof raw.status === "string") {
    return {
      status: raw.status,
      ready: raw.status === "ready",
    };
  }
  const ready = Boolean(raw.ready);
  return {
    status: ready ? "ready" : "not_ready",
    ready,
  };
}

export async function getCollectorReady(signal?: AbortSignal): Promise<CollectorReadyStatus> {
  try {
    const raw = await fetchJSON<{ status?: string; ready?: boolean }>(
      "/ready",
      signal ? { signal } : undefined
    );
    return normalizeReadyPayload(raw);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.body) {
      try {
        const parsed = JSON.parse(error.body) as { status?: string; ready?: boolean };
        if (typeof parsed.status === "string" || typeof parsed.ready === "boolean") {
          return normalizeReadyPayload(parsed);
        }
      } catch {
        // Fall through and rethrow original ApiError.
      }
    }
    throw error;
  }
}

export async function getCollectorSchema(
  connection?: string,
  signal?: AbortSignal
): Promise<CollectorSchema>;
export async function getCollectorSchema(signal?: AbortSignal): Promise<CollectorSchema>;
export async function getCollectorSchema(
  connectionOrSignal?: string | AbortSignal,
  maybeSignal?: AbortSignal
): Promise<CollectorSchema> {
  const connection = typeof connectionOrSignal === "string" ? connectionOrSignal : undefined;
  const signal = typeof connectionOrSignal === "string" ? maybeSignal : connectionOrSignal;
  const path = connection
    ? `/schema/fields?connection=${encodeURIComponent(connection)}`
    : "/schema/fields";
  return fetchJSON<CollectorSchema>(path, signal ? { signal } : undefined);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  return fetchJSON<{ sinks: SinkHealth[] }>("/sinks", signal ? { signal } : undefined);
}
