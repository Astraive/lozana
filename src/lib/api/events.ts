import { postJSON, fetchJSON } from "./client";
import { ApiError } from "./errors";
import type { QueryResult } from "@/types/event";
import type {
  DatabaseConnectionSummary,
  DatabaseConnectionTestResult,
  DatabaseQueryResult,
} from "@/types/api";
import { lqlStringLiteral, requireLqlDuration } from "@/lib/lql/query-contract";
import {
  DEFAULT_TIME_RANGE,
  getTimeRangeBin,
  isValidAbsoluteRange,
  parseUtcInput,
  type TimeRange,
} from "@/lib/time-range";

export interface LqlQueryValue {
  type?: string;
  value: unknown;
}

export interface LqlDiagnostic {
  code?: string;
  severity?: string;
  message: string;
  primary_span?: unknown;
  labels?: unknown[];
}

export class LqlQueryError extends Error {
  status: number;
  diagnostics: LqlDiagnostic[];

  constructor(message: string, status: number, diagnostics: LqlDiagnostic[] = []) {
    super(message);
    this.name = "LqlQueryError";
    this.status = status;
    this.diagnostics = diagnostics;
  }
}

function normalizeLimit(value: number, fallback = 100): number {
  return Math.min(Math.max(1, value || fallback), 10_000);
}

function normalizePositive(value: number, fallback: number, max: number): number {
  return Math.min(Math.max(1, value || fallback), max);
}

export async function queryLqlEvents(
  query: string,
  parameters: Record<string, LqlQueryValue> = {},
  limit = 1000,
  connection?: string,
): Promise<QueryResult> {
  try {
    const body: Record<string, unknown> = {
      query,
      parameters,
      limit: normalizeLimit(limit, 1000),
    };
    if (connection) body.connection = connection;
    const result = await postJSON<{ columns?: string[]; rows?: Record<string, unknown>[]; duration_ms?: number }>(
      "/lql/query",
      body
    );
    return {
      columns: result.columns || [],
      rows: result.rows || [],
      duration_ms: result.duration_ms,
    };
  } catch (error) {
    if (error instanceof ApiError) {
      try {
        const body = JSON.parse(error.body) as { error?: string; diagnostics?: LqlDiagnostic[] };
        throw new LqlQueryError(body.error || "LQL compilation failed", error.status, body.diagnostics || []);
      } catch (parseError) {
        if (parseError instanceof LqlQueryError) throw parseError;
      }
    }
    throw error;
  }
}

export async function listDatabaseConnections(): Promise<DatabaseConnectionSummary[]> {
  const result = await fetchJSON<{ connections?: DatabaseConnectionSummary[] }>(
    "/database/connections"
  );
  return result.connections || [];
}

export async function testDatabaseConnection(
  name: string
): Promise<DatabaseConnectionTestResult> {
  return postJSON<DatabaseConnectionTestResult>(
    `/database/connections/${encodeURIComponent(name)}/test`,
    {}
  );
}

export async function queryDatabase(
  query: string,
  parameters: Record<string, LqlQueryValue> = {},
  limit = 1000,
  connection?: string
): Promise<DatabaseQueryResult> {
  const body: Record<string, unknown> = {
    query,
    parameters,
    limit: normalizeLimit(limit, 1000),
  };
  if (connection) body.connection = connection;
  return postJSON<DatabaseQueryResult>("/database/query", body);
}

export type TraceSearchTimeRange = "15m" | "1h" | "6h" | "24h" | "7d";
export type TraceStatusFilter = "all" | "error" | "4xx" | "5xx";

export interface TraceSearchFilters {
  service?: string;
  operation?: string;
  errorsOnly?: boolean;
  statusClass?: TraceStatusFilter;
  minDurationMs?: number;
  timeRange?: TraceSearchTimeRange;
  traceId?: string;
  limit?: number;
}

const VALID_TRACE_TIME_RANGES = new Set<TraceSearchTimeRange>([
  "15m",
  "1h",
  "6h",
  "24h",
  "7d",
]);

export function buildTraceSearchQuery(filters: TraceSearchFilters = {}): string {
  const parts: string[] = ['from events', 'where trace_id != ""'];

  const timeRange: TraceSearchTimeRange =
    filters.timeRange && VALID_TRACE_TIME_RANGES.has(filters.timeRange)
      ? filters.timeRange
      : "1h";
  parts.push(`where timestamp >= ago(${timeRange})`);

  const service = filters.service?.trim();
  if (service && service !== "all") {
    parts.push(`where service = ${lqlStringLiteral(service)}`);
  }

  const operation = filters.operation?.trim();
  if (operation) {
    const literal = lqlStringLiteral(operation);
    parts.push(`where event contains ${literal} or route contains ${literal}`);
  }

  const statusClass = filters.statusClass ?? "all";
  if (filters.errorsOnly || statusClass === "error") {
    parts.push('where level = "error" or level = "fatal" or status_code >= 500');
  } else if (statusClass === "4xx") {
    parts.push("where status_code >= 400 and status_code < 500");
  } else if (statusClass === "5xx") {
    parts.push("where status_code >= 500");
  }

  if (
    typeof filters.minDurationMs === "number" &&
    Number.isFinite(filters.minDurationMs) &&
    filters.minDurationMs > 0
  ) {
    parts.push(`where duration_ms >= ${filters.minDurationMs}`);
  }

  const traceId = filters.traceId?.trim();
  if (traceId) {
    parts.push(`where trace_id = ${lqlStringLiteral(traceId)}`);
  }

  const limit = normalizePositive(filters.limit ?? 25, 25, 100);
  parts.push(
    "summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id, service"
  );
  parts.push("sort max_duration_ms desc");
  parts.push(`take ${limit}`);

  return parts.join(" | ");
}

export async function searchTraces(filters: TraceSearchFilters = {}): Promise<QueryResult> {
  const limit = normalizePositive(filters.limit ?? 25, 25, 100);
  return queryLqlEvents(buildTraceSearchQuery({ ...filters, limit }), {}, limit);
}

export async function getTraceEvents(traceId: string): Promise<QueryResult> {
  return queryLqlEvents(`from events | where trace_id = ${lqlStringLiteral(traceId)} | sort timestamp asc | take 500`, {}, 500);
}

export async function getServiceEvents(service: string, limit = 100): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  return queryLqlEvents(`from events | where service = ${lqlStringLiteral(service)} | sort timestamp desc | take ${normalized}`, {}, normalized);
}

function buildTimeRangeClause(
  timeRange?: TimeRange | string,
): { clause: string; parameters: Record<string, LqlQueryValue> } {
  if (!timeRange) {
    return { clause: "", parameters: {} };
  }
  if (typeof timeRange === "string") {
    return {
      clause: ` | where timestamp >= ago(${requireLqlDuration(timeRange)})`,
      parameters: {},
    };
  }
  if (timeRange.type === "relative") {
    return {
      clause: ` | where timestamp >= ago(${requireLqlDuration(timeRange.preset)})`,
      parameters: {},
    };
  }
  if (!isValidAbsoluteRange(timeRange.from, timeRange.to)) {
    throw new Error("Absolute time range start must precede end");
  }
  const fromIso = parseUtcInput(timeRange.from)!;
  const toIso = parseUtcInput(timeRange.to)!;
  return {
    clause: " | where timestamp >= $time_from and timestamp <= $time_to",
    parameters: {
      time_from: { type: "timestamp", value: fromIso },
      time_to: { type: "timestamp", value: toIso },
    },
  };
}

export async function getErrorEvents(
  limit = 100,
  timeRange?: TimeRange | string,
): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | where level = "error" or level = "fatal" | sort timestamp desc | take ${normalized}`,
    parameters,
    normalized,
  );
}

export async function getEventById(eventId: string): Promise<QueryResult> {
  return queryLqlEvents(`from events | where event_id = ${lqlStringLiteral(eventId)} | take 1`, {}, 1);
}

export async function getRecentEvents(limit = 50): Promise<QueryResult> {
  const normalized = normalizeLimit(limit, 50);
  return queryLqlEvents(`from events | sort timestamp desc | take ${normalized}`, {}, normalized);
}

export async function getEventsOverTime(
  timeRange: TimeRange | string = DEFAULT_TIME_RANGE,
  binSize?: string,
): Promise<QueryResult> {
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  const validatedBin = binSize ? requireLqlDuration(binSize) : getTimeRangeBin(timeRange);
  return queryLqlEvents(
    `from events${clause} | summarize event_count = count() by bin(timestamp, ${validatedBin}) | sort bin asc`,
    parameters,
    1000,
  );
}

export async function getTopServices(
  limit = 10,
  timeRange?: TimeRange | string,
): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | summarize event_count = count() by service | sort event_count desc | take ${normalized}`,
    parameters,
    normalized,
  );
}

export async function getTopErrors(
  limit = 10,
  timeRange?: TimeRange | string,
): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take ${normalized}`,
    parameters,
    normalized,
  );
}

export async function getErrorSummary(): Promise<QueryResult> {
  return queryLqlEvents(
    `from events | where level = "error" or level = "fatal" | summarize event_count = count()`,
    {},
    1,
  );
}

export async function getDistinctServices(): Promise<string[]> {
  const res = await queryLqlEvents("from events | distinct service | take 100");
  return res.rows.map((r) => String(r.service || r.distinct_service || "")).filter(Boolean);
}

export async function getDistinctEnvironments(): Promise<string[]> {
  const res = await queryLqlEvents("from events | distinct environment | take 50");
  return res.rows.map((r) => String(r.environment || r.distinct_environment || "")).filter(Boolean);
}
