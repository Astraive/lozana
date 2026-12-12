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

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function formatUptimeSeconds(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function normalizeSinkHealth(raw: RawSinkStatus | null | undefined): SinkHealth {
  return {
    name: asString(raw?.name, "unknown"),
    status: asString(raw?.status, "unknown"),
    events_written: asFiniteNumber(raw?.events_written) ?? 0,
    errors: asFiniteNumber(raw?.errors) ?? 0,
    circuit_state: typeof raw?.circuit_state === "string" ? raw.circuit_state : undefined,
    last_error: typeof raw?.last_error === "string" ? raw.last_error : undefined,
  };
}

export function normalizeCollectorHealth(
  raw: RawCollectorStatus | null | undefined
): CollectorHealth {
  const accepted =
    asFiniteNumber(raw?.events_accepted) ??
    asFiniteNumber(raw?.ingest?.accepted) ??
    0;
  const rejected =
    asFiniteNumber(raw?.events_rejected) ??
    asFiniteNumber(raw?.ingest?.rejected) ??
    0;
  const invalid = asFiniteNumber(raw?.ingest?.invalid);
  const duplicates = asFiniteNumber(raw?.ingest?.duplicates);
  const quarantined = asFiniteNumber(raw?.events_quarantined) ?? invalid ?? 0;
  const dropped = asFiniteNumber(raw?.events_dropped) ?? duplicates ?? 0;
  const ingested =
    asFiniteNumber(raw?.events_ingested) ??
    (raw?.ingest ? accepted + rejected + (invalid ?? 0) + (duplicates ?? 0) : accepted + rejected);
  const queueDepth = asFiniteNumber(raw?.queue?.depth);
  const dlqSize = asFiniteNumber(raw?.dlq_size) ?? queueDepth ?? 0;
  const uptimeSeconds = asFiniteNumber(raw?.uptime_seconds);
  const uptime =
    typeof raw?.uptime === "string"
      ? raw.uptime
      : uptimeSeconds !== undefined
        ? formatUptimeSeconds(uptimeSeconds)
        : "";
  const sinks = Array.isArray(raw?.sinks)
    ? raw.sinks.map((entry) => normalizeSinkHealth(entry as RawSinkStatus))
    : [];

  return {
    status: asString(raw?.status, "unknown"),
    version: asString(raw?.version, ""),
    uptime,
    uptime_seconds: uptimeSeconds,
    reliability_mode:
      typeof raw?.reliability_mode === "string" ? raw.reliability_mode : undefined,
    events_ingested: ingested,
    events_accepted: accepted,
    events_rejected: rejected,
    events_dropped: dropped,
    events_quarantined: quarantined,
    dlq_size: dlqSize,
    ingest: raw?.ingest
      ? {
          accepted: asFiniteNumber(raw.ingest.accepted) ?? 0,
          rejected: asFiniteNumber(raw.ingest.rejected) ?? 0,
          invalid: asFiniteNumber(raw.ingest.invalid) ?? 0,
          duplicates: asFiniteNumber(raw.ingest.duplicates) ?? 0,
        }
      : undefined,
    queue: raw?.queue
      ? {
          mode: typeof raw.queue.mode === "string" ? raw.queue.mode : undefined,
          depth: queueDepth ?? 0,
          spool_bytes: asFiniteNumber(raw.queue.spool_bytes),
          queue_bytes: asFiniteNumber(raw.queue.queue_bytes),
        }
      : undefined,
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

export async function getCollectorHealth(): Promise<CollectorHealth> {
  const raw = await fetchJSON<RawCollectorStatus>("/status");
  return normalizeCollectorHealth(raw);
}

export async function getCollectorVersion(): Promise<CollectorVersion> {
  const raw = await fetchJSON<RawCollectorVersion>("/version");
  return normalizeCollectorVersion(raw);
}

export async function getCollectorReady(): Promise<CollectorReady> {
  try {
    const raw = await fetchJSON<RawCollectorReady>("/ready");
    return normalizeCollectorReady(raw);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) {
      try {
        const parsed = JSON.parse(error.body) as RawCollectorReady;
        if (typeof parsed === "object" && parsed !== null) {
          return normalizeCollectorReady(parsed);
        }
      } catch {
        // Fall through to rethrow if body is not JSON
      }
    }
    throw error;
  }
}

export async function getCollectorSchema(): Promise<CollectorSchema> {
  const raw = await fetchJSON<RawCollectorSchema>("/schema");
  return normalizeCollectorSchema(raw);
}

export async function getCollectorSinks(): Promise<{ sinks: SinkHealth[] }> {
  const raw = await fetchJSON<{ sinks?: unknown }>("/sinks");
  const sinks = Array.isArray(raw?.sinks)
    ? raw.sinks.map((entry) => normalizeSinkHealth(entry as RawSinkStatus))
    : [];
  return { sinks };
}
