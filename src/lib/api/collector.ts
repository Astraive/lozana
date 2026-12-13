import { fetchJSON } from "./client";
import { ApiError } from "./errors";
import type {
  CollectorHealth,
  CollectorReady,
  CollectorVersion,
  SinkHealth,
} from "@/types/event";
import type { CollectorSchema } from "@/types/cortex";

export interface RawCollectorIngest {
  accepted?: unknown;
  rejected?: unknown;
  invalid?: unknown;
  duplicates?: unknown;
}

export interface RawCollectorQueue {
  mode?: unknown;
  depth?: unknown;
  spool_bytes?: unknown;
  queue_bytes?: unknown;
}

export interface RawCollectorSink {
  name?: unknown;
  status?: unknown;
  events_written?: unknown;
  errors?: unknown;
  circuit_state?: unknown;
  last_error?: unknown;
}

export interface RawCollectorStatus {
  status?: unknown;
  version?: unknown;
  uptime?: unknown;
  uptime_seconds?: unknown;
  reliability_mode?: unknown;
  ingest?: RawCollectorIngest | null;
  queue?: RawCollectorQueue | null;
  events_ingested?: unknown;
  events_accepted?: unknown;
  events_rejected?: unknown;
  events_dropped?: unknown;
  events_quarantined?: unknown;
  dlq_size?: unknown;
  queue_depth?: unknown;
  sinks?: RawCollectorSink[] | null;
}

interface RawDlqResponse {
  count?: unknown;
  events?: unknown[];
}

export interface RawCollectorVersion {
  version?: unknown;
  build?: unknown;
  ingest_api_version?: unknown;
  schema_version?: unknown;
  event_version?: unknown;
}

export interface RawCollectorReady {
  ready?: unknown;
  status?: unknown;
}

export type CollectorReadyStatus = CollectorReady;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

export function formatUptime(seconds: number): string {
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

function normalizeSink(sink: RawCollectorSink | null | undefined): SinkHealth {
  const eventsWritten = asFiniteNumber(sink?.events_written);
  const errors = asFiniteNumber(sink?.errors);
  const circuitState = asNonEmptyString(sink?.circuit_state);
  const lastError = asNonEmptyString(sink?.last_error);

  return {
    name: typeof sink?.name === "string" ? sink.name : "",
    status: asNonEmptyString(sink?.status) ?? "unknown",
    ...(eventsWritten != null ? { events_written: eventsWritten } : {}),
    ...(errors != null ? { errors } : {}),
    ...(circuitState ? { circuit_state: circuitState } : {}),
    ...(lastError ? { last_error: lastError } : {}),
  };
}

export function normalizeCollectorHealth(
  raw: RawCollectorStatus | null | undefined,
  options?: { sinks?: RawCollectorSink[] | null; dlqSize?: number | null },
): CollectorHealth {
  const data = raw && typeof raw === "object" ? raw : {};
  const ingest = data.ingest && typeof data.ingest === "object" ? data.ingest : null;

  const nestedAccepted = asFiniteNumber(ingest?.accepted);
  const nestedRejected = asFiniteNumber(ingest?.rejected);
  const nestedInvalid = asFiniteNumber(ingest?.invalid);
  const hasNestedIngest =
    nestedAccepted != null ||
    nestedRejected != null ||
    nestedInvalid != null;

  const eventsAccepted =
    nestedAccepted ?? asFiniteNumber(data.events_accepted) ?? 0;

  const eventsRejected =
    nestedRejected ?? asFiniteNumber(data.events_rejected) ?? 0;

  const eventsQuarantined =
    nestedInvalid ?? asFiniteNumber(data.events_quarantined);

  const eventsIngested =
    asFiniteNumber(data.events_ingested) ??
    (hasNestedIngest
      ? eventsAccepted + eventsRejected + (eventsQuarantined ?? 0)
      : 0);

  const uptimeSeconds = asFiniteNumber(data.uptime_seconds);
  const uptime =
    typeof data.uptime === "string"
      ? data.uptime
      : uptimeSeconds != null && uptimeSeconds >= 0
        ? formatUptime(uptimeSeconds)
        : "";

  const rawSinks = Array.isArray(options?.sinks)
    ? options.sinks
    : Array.isArray(data.sinks)
      ? data.sinks
      : [];
  const sinks: SinkHealth[] = rawSinks.map(normalizeSink);

  const dlqSize =
    options?.dlqSize !== undefined
      ? options.dlqSize
      : asFiniteNumber(data.dlq_size);

  return {
    status: asNonEmptyString(data.status) ?? "unknown",
    version: typeof data.version === "string" ? data.version : "",
    uptime,
    events_ingested: eventsIngested,
    events_accepted: eventsAccepted,
    events_rejected: eventsRejected,
    events_dropped: asFiniteNumber(data.events_dropped) ?? 0,
    events_quarantined: eventsQuarantined,
    dlq_size: dlqSize,
    sinks,
  };
}

export function normalizeCollectorVersion(
  raw: RawCollectorVersion | null | undefined,
): CollectorVersion {
  const data = raw && typeof raw === "object" ? raw : {};
  const build = asNonEmptyString(data.build);
  const ingestApiVersion = asNonEmptyString(data.ingest_api_version);
  const schemaVersion = asNonEmptyString(data.schema_version);
  const eventVersion = asNonEmptyString(data.event_version);

  return {
    version: typeof data.version === "string" ? data.version : "",
    ...(build ? { build } : {}),
    ...(ingestApiVersion ? { ingest_api_version: ingestApiVersion } : {}),
    ...(schemaVersion ? { schema_version: schemaVersion } : {}),
    ...(eventVersion ? { event_version: eventVersion } : {}),
  };
}

export function normalizeCollectorReady(
  raw: RawCollectorReady | null | undefined,
): CollectorReady {
  const data = raw && typeof raw === "object" ? raw : {};
  const status = asNonEmptyString(data.status);
  const ready =
    typeof data.ready === "boolean"
      ? data.ready
      : status?.trim().toLowerCase() === "ready";

  return {
    ready,
    ...(status ? { status } : {}),
  };
}

export async function getCollectorHealth(signal?: AbortSignal): Promise<CollectorHealth> {
  const init = signal ? { signal } : undefined;
  const [statusRaw, sinksRes, dlqRes] = await Promise.all([
    fetchJSON<RawCollectorStatus>("/status", init),
    fetchJSON<{ sinks?: RawCollectorSink[] }>("/sinks", init).catch(() => null),
    fetchJSON<RawDlqResponse>("/dlq", init).catch(() => null),
  ]);

  const dlqSize =
    asFiniteNumber(dlqRes?.count) ??
    (Array.isArray(dlqRes?.events) ? dlqRes.events.length : null) ??
    asFiniteNumber(statusRaw?.dlq_size) ??
    0;

  return normalizeCollectorHealth(statusRaw, {
    sinks: Array.isArray(sinksRes?.sinks) ? sinksRes.sinks : undefined,
    dlqSize,
  });
}

export async function getCollectorVersion(signal?: AbortSignal): Promise<CollectorVersion> {
  const raw = await fetchJSON<RawCollectorVersion>("/version", signal ? { signal } : undefined);
  return normalizeCollectorVersion(raw);
}

export async function getCollectorReady(signal?: AbortSignal): Promise<CollectorReadyStatus> {
  try {
    const raw = await fetchJSON<RawCollectorReady>(
      "/ready",
      signal ? { signal } : undefined,
    );
    return normalizeCollectorReady(raw);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.body) {
      try {
        const parsed = JSON.parse(error.body) as RawCollectorReady;
        if (typeof parsed.status === "string" || typeof parsed.ready === "boolean") {
          return normalizeCollectorReady(parsed);
        }
      } catch {
        // Fall through and rethrow original ApiError.
      }
    }
    throw error;
  }
}

export async function getCollectorSchema(signal?: AbortSignal): Promise<CollectorSchema> {
  return fetchJSON<CollectorSchema>("/schema", signal ? { signal } : undefined);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  return fetchJSON<{ sinks: SinkHealth[] }>("/sinks", signal ? { signal } : undefined);
}
