import { fetchJSON } from "./client";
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

  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return secs > 0 ? `${minutes}m ${secs}s` : `${minutes}m`;
  return `${secs}s`;
}

export function normalizeCollectorHealth(raw: RawCollectorStatus | null | undefined): CollectorHealth {
  const data = raw && typeof raw === "object" ? raw : {};
  const ingest = data.ingest && typeof data.ingest === "object" ? data.ingest : null;
  const queue = data.queue && typeof data.queue === "object" ? data.queue : null;

  const nestedAccepted = asFiniteNumber(ingest?.accepted);
  const nestedRejected = asFiniteNumber(ingest?.rejected);
  const nestedInvalid = asFiniteNumber(ingest?.invalid);
  const nestedDuplicates = asFiniteNumber(ingest?.duplicates);
  const hasNestedIngest =
    nestedAccepted != null ||
    nestedRejected != null ||
    nestedInvalid != null ||
    nestedDuplicates != null;

  const eventsAccepted =
    nestedAccepted ?? asFiniteNumber(data.events_accepted) ?? 0;

  const eventsRejected =
    nestedRejected != null || nestedInvalid != null
      ? (nestedRejected ?? 0) + (nestedInvalid ?? 0)
      : (asFiniteNumber(data.events_rejected) ?? 0);

  const eventsIngested = hasNestedIngest
    ? (nestedAccepted ?? 0) +
      (nestedRejected ?? 0) +
      (nestedInvalid ?? 0) +
      (nestedDuplicates ?? 0)
    : (asFiniteNumber(data.events_ingested) ?? 0);

  const uptimeSeconds = asFiniteNumber(data.uptime_seconds);
  const uptime =
    asNonEmptyString(data.uptime) ??
    (uptimeSeconds != null && uptimeSeconds >= 0 ? formatUptime(uptimeSeconds) : "");

  const queueDepth = asFiniteNumber(queue?.depth) ?? asFiniteNumber(data.queue_depth);
  const reliabilityMode = asNonEmptyString(data.reliability_mode);
  const queueMode = asNonEmptyString(queue?.mode) ?? reliabilityMode;

  const sinks: SinkHealth[] = Array.isArray(data.sinks)
    ? data.sinks.map((sink) => ({
        name: typeof sink?.name === "string" ? sink.name : "",
        status: asNonEmptyString(sink?.status) ?? "unknown",
        events_written: asFiniteNumber(sink?.events_written) ?? 0,
        errors: asFiniteNumber(sink?.errors) ?? 0,
      }))
    : [];

  return {
    status: asNonEmptyString(data.status) ?? "unknown",
    version: typeof data.version === "string" ? data.version : "",
    uptime,
    ...(uptimeSeconds != null ? { uptime_seconds: uptimeSeconds } : {}),
    ...(reliabilityMode ? { reliability_mode: reliabilityMode } : {}),
    events_ingested: eventsIngested,
    events_accepted: eventsAccepted,
    events_rejected: eventsRejected,
    events_dropped: asFiniteNumber(data.events_dropped) ?? 0,
    events_quarantined: asFiniteNumber(data.events_quarantined),
    dlq_size: asFiniteNumber(data.dlq_size),
    queue_depth: queueDepth,
    ...(queueMode ? { queue_mode: queueMode } : {}),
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

export async function getCollectorHealth(): Promise<CollectorHealth> {
  const raw = await fetchJSON<RawCollectorStatus>("/status");
  return normalizeCollectorHealth(raw);
}

export async function getCollectorVersion(): Promise<CollectorVersion> {
  const raw = await fetchJSON<RawCollectorVersion>("/version");
  return normalizeCollectorVersion(raw);
}

export async function getCollectorReady(): Promise<CollectorReady> {
  const raw = await fetchJSON<RawCollectorReady>("/ready");
  return normalizeCollectorReady(raw);
}

export async function getCollectorSchema(): Promise<CollectorSchema> {
  return fetchJSON<CollectorSchema>("/schema");
}

export async function getCollectorSinks(): Promise<{ sinks: SinkHealth[] }> {
  return fetchJSON<{ sinks: SinkHealth[] }>("/sinks");
}
