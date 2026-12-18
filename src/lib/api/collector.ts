import { fetchJSON } from "./client";
import { ApiError } from "./errors";
import type {
  CollectorHealth,
  CollectorReady,
  CollectorVersion,
  SinkHealth,
} from "@/types/event";
import type {
  CollectorSchema,
  SchemaField,
  SchemaRegistryEntry,
} from "@/types/cortex";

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
  sinks?: RawCollectorSink[] | unknown;
}

interface RawDlqResponse {
  count?: unknown;
  events?: unknown;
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

interface RawSchemaRegistryEntry {
  schema_version?: unknown;
  event_version?: unknown;
  required_fields?: unknown;
  SchemaVersion?: unknown;
  EventVersion?: unknown;
  RequiredFields?: unknown;
}

interface RawCollectorSchema {
  mode?: unknown;
  schema_version?: unknown;
  event_version?: unknown;
  registry?: unknown;
  quarantine_path?: unknown;
  fields?: unknown;
  custom_attributes?: unknown;
}

export type CollectorReadyStatus = CollectorReady;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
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

export function normalizeSinkHealth(sink: RawCollectorSink | null | undefined): SinkHealth {
  const eventsWritten = asFiniteNumber(sink?.events_written);
  const errors = asFiniteNumber(sink?.errors);
  const circuitState = asNonEmptyString(sink?.circuit_state);
  const lastError = asNonEmptyString(sink?.last_error);

  return {
    name: asString(sink?.name, "unknown"),
    status: asNonEmptyString(sink?.status) ?? "unknown",
    ...(eventsWritten != null ? { events_written: eventsWritten } : {}),
    ...(errors != null ? { errors } : {}),
    ...(circuitState ? { circuit_state: circuitState } : {}),
    ...(lastError ? { last_error: lastError } : {}),
  };
}

export function normalizeCollectorHealth(
  raw: RawCollectorStatus | null | undefined,
  options?: { sinks?: RawCollectorSink[] | unknown; dlqSize?: number | null },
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
  const sinks: SinkHealth[] = rawSinks.map((entry) =>
    normalizeSinkHealth(entry as RawCollectorSink),
  );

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

function normalizeSchemaRegistryEntry(
  raw: RawSchemaRegistryEntry | null | undefined,
): SchemaRegistryEntry {
  const rawFields = Array.isArray(raw?.required_fields)
    ? raw.required_fields
    : Array.isArray(raw?.RequiredFields)
      ? raw.RequiredFields
      : [];
  return {
    schema_version: asString(raw?.schema_version ?? raw?.SchemaVersion, ""),
    event_version: asString(raw?.event_version ?? raw?.EventVersion, ""),
    required_fields: rawFields.filter((item): item is string => typeof item === "string"),
  };
}

export function normalizeCollectorSchema(
  raw: RawCollectorSchema | null | undefined,
): CollectorSchema {
  const registry = Array.isArray(raw?.registry)
    ? raw.registry.map((entry) =>
        normalizeSchemaRegistryEntry(entry as RawSchemaRegistryEntry),
      )
    : [];

  let fields: SchemaField[];
  if (Array.isArray(raw?.fields)) {
    fields = raw.fields as SchemaField[];
  } else {
    const seen = new Set<string>();
    fields = [];
    for (const entry of registry) {
      for (const name of entry.required_fields) {
        if (!seen.has(name)) {
          seen.add(name);
          fields.push({ name, type: "string" });
        }
      }
    }
  }

  const customAttributes = Array.isArray(raw?.custom_attributes)
    ? raw.custom_attributes.filter((item): item is string => typeof item === "string")
    : [];

  return {
    mode: asString(raw?.mode, "off"),
    schema_version: asString(raw?.schema_version, ""),
    event_version: asString(raw?.event_version, ""),
    registry,
    quarantine_path:
      typeof raw?.quarantine_path === "string" ? raw.quarantine_path : undefined,
    fields,
    custom_attributes: customAttributes,
  };
}

export async function getCollectorHealth(signal?: AbortSignal): Promise<CollectorHealth> {
  const init = signal ? { signal } : undefined;
  const [statusRaw, sinksRes, dlqRes] = await Promise.all([
    fetchJSON<RawCollectorStatus>("/status", init),
    fetchJSON<{ sinks?: unknown }>("/sinks", init).catch(() => null),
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
        if (typeof parsed === "object" && parsed !== null) {
          return normalizeCollectorReady(parsed);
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
  const signal =
    typeof connectionOrSignal === "string" || connectionOrSignal === undefined
      ? maybeSignal
      : connectionOrSignal;
  const path = connection
    ? `/schema/fields?connection=${encodeURIComponent(connection)}`
    : "/schema/fields";
  const raw = await fetchJSON<RawCollectorSchema>(path, signal ? { signal } : undefined);
  return normalizeCollectorSchema(raw);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  const raw = await fetchJSON<{ sinks?: unknown }>("/sinks", signal ? { signal } : undefined);
  const sinks = Array.isArray(raw?.sinks)
    ? raw.sinks.map((entry) => normalizeSinkHealth(entry as RawCollectorSink))
    : [];
  return { sinks };
}
