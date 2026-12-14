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

interface RawSinkStatus {
  name?: unknown;
  status?: unknown;
  events_written?: unknown;
  errors?: unknown;
  circuit_state?: unknown;
  last_error?: unknown;
}

interface RawCollectorStatus {
  status?: unknown;
  version?: unknown;
  uptime?: unknown;
  uptime_seconds?: unknown;
  reliability_mode?: unknown;
  events_ingested?: unknown;
  events_accepted?: unknown;
  events_rejected?: unknown;
  events_dropped?: unknown;
  events_quarantined?: unknown;
  dlq_size?: unknown;
  ingest?: {
    accepted?: unknown;
    rejected?: unknown;
    invalid?: unknown;
    duplicates?: unknown;
  };
  queue?: {
    mode?: unknown;
    depth?: unknown;
    spool_bytes?: unknown;
    queue_bytes?: unknown;
  };
  sinks?: unknown;
}

interface RawDlqResponse {
  count?: unknown;
  events?: unknown;
}

interface RawCollectorVersion {
  version?: unknown;
  build?: unknown;
  ingest_api_version?: unknown;
  schema_version?: unknown;
  event_version?: unknown;
}

interface RawCollectorReady {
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

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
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

export function normalizeSinkHealth(raw: RawSinkStatus | null | undefined): SinkHealth {
  const sink: SinkHealth = {
    name: asString(raw?.name, "unknown"),
    status: asString(raw?.status, "unknown"),
  };
  const eventsWritten = asFiniteNumber(raw?.events_written);
  if (eventsWritten !== undefined) {
    sink.events_written = eventsWritten;
  }
  const errors = asFiniteNumber(raw?.errors);
  if (errors !== undefined) {
    sink.errors = errors;
  }
  if (typeof raw?.circuit_state === "string") {
    sink.circuit_state = raw.circuit_state;
  }
  if (typeof raw?.last_error === "string") {
    sink.last_error = raw.last_error;
  }
  return sink;
}

export function normalizeCollectorHealth(
  statusRaw: RawCollectorStatus | null | undefined,
  sinksRes?: { sinks?: unknown } | null,
  dlqRes?: RawDlqResponse | null,
): CollectorHealth {
  const accepted =
    asFiniteNumber(statusRaw?.ingest?.accepted) ??
    asFiniteNumber(statusRaw?.events_accepted) ??
    0;
  const rejected =
    asFiniteNumber(statusRaw?.ingest?.rejected) ??
    asFiniteNumber(statusRaw?.events_rejected) ??
    0;
  const invalid =
    asFiniteNumber(statusRaw?.ingest?.invalid) ??
    asFiniteNumber(statusRaw?.events_quarantined) ??
    0;
  const ingested =
    asFiniteNumber(statusRaw?.events_ingested) ?? accepted + rejected + invalid;
  const dropped = asFiniteNumber(statusRaw?.events_dropped) ?? 0;

  const uptimeSeconds = asFiniteNumber(statusRaw?.uptime_seconds);
  const uptime =
    typeof statusRaw?.uptime === "string"
      ? statusRaw.uptime
      : uptimeSeconds != null
        ? formatUptimeSeconds(uptimeSeconds)
        : "";

  const rawSinks = Array.isArray(sinksRes?.sinks)
    ? sinksRes.sinks
    : Array.isArray(statusRaw?.sinks)
      ? statusRaw.sinks
      : [];
  const sinks = rawSinks.map((entry) => normalizeSinkHealth(entry as RawSinkStatus));

  const dlqSize =
    asFiniteNumber(dlqRes?.count) ??
    (Array.isArray(dlqRes?.events) ? dlqRes.events.length : undefined) ??
    asFiniteNumber(statusRaw?.dlq_size) ??
    0;

  return {
    status: asString(statusRaw?.status, "unknown"),
    version: asString(statusRaw?.version, ""),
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

export function normalizeCollectorVersion(
  raw: RawCollectorVersion | null | undefined
): CollectorVersion {
  return {
    version: asString(raw?.version, ""),
    build: typeof raw?.build === "string" ? raw.build : undefined,
    ingest_api_version:
      typeof raw?.ingest_api_version === "string" ? raw.ingest_api_version : undefined,
    schema_version:
      typeof raw?.schema_version === "string" ? raw.schema_version : undefined,
    event_version:
      typeof raw?.event_version === "string" ? raw.event_version : undefined,
  };
}

export function normalizeCollectorReady(
  raw: RawCollectorReady | null | undefined
): CollectorReady {
  const status = asString(raw?.status, "");
  if (typeof raw?.ready === "boolean") {
    return {
      ready: raw.ready,
      status: status || (raw.ready ? "ready" : "not_ready"),
    };
  }
  const ready = status.trim().toLowerCase() === "ready";
  return {
    ready,
    status: status || (ready ? "ready" : "not_ready"),
  };
}

function normalizeSchemaRegistryEntry(
  raw: RawSchemaRegistryEntry | null | undefined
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
  raw: RawCollectorSchema | null | undefined
): CollectorSchema {
  const registry = Array.isArray(raw?.registry)
    ? raw.registry.map((entry) =>
        normalizeSchemaRegistryEntry(entry as RawSchemaRegistryEntry)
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

  return normalizeCollectorHealth(statusRaw, sinksRes, dlqRes);
}

export async function getCollectorVersion(signal?: AbortSignal): Promise<CollectorVersion> {
  const raw = await fetchJSON<RawCollectorVersion>("/version", signal ? { signal } : undefined);
  return normalizeCollectorVersion(raw);
}

export async function getCollectorReady(signal?: AbortSignal): Promise<CollectorReady> {
  try {
    const raw = await fetchJSON<RawCollectorReady>("/ready", signal ? { signal } : undefined);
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
  const signal = typeof connectionOrSignal === "string" ? maybeSignal : connectionOrSignal;
  const path = connection
    ? `/schema/fields?connection=${encodeURIComponent(connection)}`
    : "/schema/fields";
  const raw = await fetchJSON<RawCollectorSchema>(path, signal ? { signal } : undefined);
  return normalizeCollectorSchema(raw);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  const raw = await fetchJSON<{ sinks?: unknown }>("/sinks", signal ? { signal } : undefined);
  const sinks = Array.isArray(raw?.sinks)
    ? raw.sinks.map((entry) => normalizeSinkHealth(entry as RawSinkStatus))
    : [];
  return { sinks };
}
