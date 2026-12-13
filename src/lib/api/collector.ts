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

export interface CollectorReadyStatus {
  status: string;
  ready: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function formatUptimeSeconds(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const days = Math.floor(whole / 86_400);
  const hours = Math.floor((whole % 86_400) / 3_600);
  const minutes = Math.floor((whole % 3_600) / 60);
  const secs = whole % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return parts.join(" ");
}

export function normalizeSinkHealth(raw: unknown): SinkHealth {
  const sink = asRecord(raw);
  const name = toOptionalString(sink.name)?.trim() || "unknown";
  const status = toOptionalString(sink.status)?.trim() || "unknown";
  const result: SinkHealth = {
    name,
    status,
  };
  const eventsWritten = toFiniteNumber(sink.events_written);
  if (eventsWritten !== undefined) {
    result.events_written = eventsWritten;
  }
  const errors = toFiniteNumber(sink.errors);
  if (errors !== undefined) {
    result.errors = errors;
  }
  const circuitState = toOptionalString(sink.circuit_state);
  if (circuitState !== undefined) {
    result.circuit_state = circuitState;
  }
  const lastError = toOptionalString(sink.last_error);
  if (lastError !== undefined) {
    result.last_error = lastError;
  }
  return result;
}

export function normalizeCollectorHealth(
  raw: unknown,
  sinksRaw?: unknown,
  dlqRaw?: unknown,
): CollectorHealth {
  const payload = asRecord(raw);
  const ingest = asRecord(payload.ingest);
  const sinksPayload = asRecord(sinksRaw);
  const dlqPayload = asRecord(dlqRaw);

  const uptimeSeconds = toFiniteNumber(payload.uptime_seconds);
  const rawUptime = toOptionalString(payload.uptime);
  const uptime =
    rawUptime !== undefined
      ? rawUptime
      : uptimeSeconds !== undefined
        ? formatUptimeSeconds(uptimeSeconds)
        : "";

  const eventsAccepted =
    toFiniteNumber(ingest.accepted) ??
    toFiniteNumber(payload.events_accepted) ??
    0;
  const eventsRejected =
    toFiniteNumber(ingest.rejected) ??
    toFiniteNumber(payload.events_rejected) ??
    0;
  const eventsQuarantined =
    toFiniteNumber(ingest.invalid) ??
    toFiniteNumber(payload.events_quarantined) ??
    0;
  const eventsIngested =
    toFiniteNumber(payload.events_ingested) ??
    eventsAccepted + eventsRejected + eventsQuarantined;
  const eventsDropped = toFiniteNumber(payload.events_dropped) ?? 0;

  const dlqSize =
    toFiniteNumber(dlqPayload.count) ??
    (Array.isArray(dlqPayload.events) ? dlqPayload.events.length : undefined) ??
    toFiniteNumber(payload.dlq_size) ??
    0;

  const sinks = Array.isArray(sinksPayload.sinks)
    ? sinksPayload.sinks.map(normalizeSinkHealth)
    : Array.isArray(payload.sinks)
      ? payload.sinks.map(normalizeSinkHealth)
      : [];

  return {
    status: toOptionalString(payload.status) ?? "unknown",
    version: toOptionalString(payload.version) ?? "",
    uptime,
    events_ingested: eventsIngested,
    events_accepted: eventsAccepted,
    events_rejected: eventsRejected,
    events_dropped: eventsDropped,
    events_quarantined: eventsQuarantined,
    dlq_size: dlqSize,
    sinks,
  };
}

export function normalizeCollectorVersion(raw: unknown): CollectorVersion {
  const payload = asRecord(raw);
  const result: CollectorVersion = {
    version: toOptionalString(payload.version) || "",
  };
  const build = toOptionalString(payload.build);
  if (build !== undefined) result.build = build;
  const ingestApiVersion = toOptionalString(payload.ingest_api_version);
  if (ingestApiVersion !== undefined) result.ingest_api_version = ingestApiVersion;
  const schemaVersion = toOptionalString(payload.schema_version);
  if (schemaVersion !== undefined) result.schema_version = schemaVersion;
  const eventVersion = toOptionalString(payload.event_version);
  if (eventVersion !== undefined) result.event_version = eventVersion;
  return result;
}

export function normalizeCollectorReady(raw: unknown): CollectorReadyStatus {
  const payload = asRecord(raw);
  const status = toOptionalString(payload.status);
  if (status !== undefined) {
    return {
      status,
      ready: status.trim().toLowerCase() === "ready",
    };
  }
  const ready = Boolean(payload.ready);
  return {
    status: ready ? "ready" : "not_ready",
    ready,
  };
}

function normalizeSchemaRegistryEntry(raw: unknown): SchemaRegistryEntry | null {
  const entry = asRecord(raw);
  const schemaVersion =
    toOptionalString(entry.schema_version) ??
    toOptionalString(entry.SchemaVersion) ??
    "";
  const eventVersion =
    toOptionalString(entry.event_version) ??
    toOptionalString(entry.EventVersion) ??
    "";
  const rawFields = Array.isArray(entry.required_fields)
    ? entry.required_fields
    : Array.isArray(entry.RequiredFields)
      ? entry.RequiredFields
      : [];
  const requiredFields = rawFields.filter(
    (field): field is string => typeof field === "string" && field.length > 0,
  );
  if (!schemaVersion && !eventVersion && requiredFields.length === 0) {
    return null;
  }
  return {
    schema_version: schemaVersion,
    event_version: eventVersion,
    required_fields: requiredFields,
  };
}

export function normalizeCollectorSchema(raw: unknown): CollectorSchema {
  const payload = asRecord(raw);
  const registry = Array.isArray(payload.registry)
    ? payload.registry
        .map(normalizeSchemaRegistryEntry)
        .filter((entry): entry is SchemaRegistryEntry => entry !== null)
    : [];

  let fields: SchemaField[];
  if (Array.isArray(payload.fields)) {
    fields = payload.fields
      .map((item): SchemaField | null => {
        const f = asRecord(item);
        const name = toOptionalString(f.name);
        if (!name) return null;
        const rawType = toOptionalString(f.type);
        const type: SchemaField["type"] =
          rawType === "number" ||
          rawType === "boolean" ||
          rawType === "timestamp" ||
          rawType === "object" ||
          rawType === "array"
            ? rawType
            : "string";
        return {
          name,
          type,
          description: toOptionalString(f.description),
          is_indexed: typeof f.is_indexed === "boolean" ? f.is_indexed : undefined,
          cardinality_hint:
            f.cardinality_hint === "low" ||
            f.cardinality_hint === "medium" ||
            f.cardinality_hint === "high"
              ? f.cardinality_hint
              : undefined,
        };
      })
      .filter((field): field is SchemaField => field !== null);
  } else {
    const seen = new Set<string>();
    fields = [];
    for (const entry of registry) {
      for (const fieldName of entry.required_fields) {
        if (!seen.has(fieldName)) {
          seen.add(fieldName);
          fields.push({ name: fieldName, type: "string" });
        }
      }
    }
  }

  const customAttributes = Array.isArray(payload.custom_attributes)
    ? payload.custom_attributes.filter((v): v is string => typeof v === "string")
    : [];

  const result: CollectorSchema = {
    fields,
    custom_attributes: customAttributes,
  };

  const mode = toOptionalString(payload.mode);
  if (mode !== undefined) result.mode = mode;
  const schemaVersion = toOptionalString(payload.schema_version);
  if (schemaVersion !== undefined) result.schema_version = schemaVersion;
  const eventVersion = toOptionalString(payload.event_version);
  if (eventVersion !== undefined) result.event_version = eventVersion;
  if (Array.isArray(payload.registry)) result.registry = registry;
  const quarantinePath = toOptionalString(payload.quarantine_path);
  if (quarantinePath !== undefined) result.quarantine_path = quarantinePath;

  return result;
}

export async function getCollectorHealth(signal?: AbortSignal): Promise<CollectorHealth> {
  const init = signal ? { signal } : undefined;
  const [statusRaw, sinksRes, dlqRes] = await Promise.all([
    fetchJSON<unknown>("/status", init),
    fetchJSON<unknown>("/sinks", init).catch(() => null),
    fetchJSON<unknown>("/dlq", init).catch(() => null),
  ]);
  return normalizeCollectorHealth(statusRaw, sinksRes, dlqRes);
}

export async function getCollectorVersion(signal?: AbortSignal): Promise<CollectorVersion> {
  const raw = await fetchJSON<unknown>("/version", signal ? { signal } : undefined);
  return normalizeCollectorVersion(raw);
}

export async function getCollectorReady(signal?: AbortSignal): Promise<CollectorReady & CollectorReadyStatus> {
  try {
    const raw = await fetchJSON<unknown>("/ready", signal ? { signal } : undefined);
    return normalizeCollectorReady(raw);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.body) {
      try {
        const parsed = JSON.parse(error.body) as unknown;
        const record = asRecord(parsed);
        if (typeof record.status === "string" || typeof record.ready === "boolean") {
          return normalizeCollectorReady(record);
        }
      } catch {
        // Fall through and rethrow original ApiError.
      }
    }
    throw error;
  }
}

export async function getCollectorSchema(signal?: AbortSignal): Promise<CollectorSchema> {
  const raw = await fetchJSON<unknown>("/schema", signal ? { signal } : undefined);
  return normalizeCollectorSchema(raw);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  const raw = await fetchJSON<unknown>("/sinks", signal ? { signal } : undefined);
  const payload = asRecord(raw);
  const sinks = Array.isArray(payload.sinks)
    ? payload.sinks.map(normalizeSinkHealth)
    : [];
  return { sinks };
}
