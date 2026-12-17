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
  buildErrorGroupsLql,
  buildErrorOccurrencesLql,
  type ErrorGroupQueryParams,
  type NormalizedErrorGroup,
} from "@/lib/errors/error-groups";
import { normalizeLozaEvent, normalizeQueryRow } from "@/lib/events/normalize";
import {
  DEFAULT_TIME_RANGE,
  getTimeRangeBin,
  isValidAbsoluteRange,
  parseUtcInput,
  type TimeRange,
} from "@/lib/time-range";

export { normalizeLozaEvent, normalizeQueryRow };

export interface LqlQueryValue {
  type?: string;
  value: unknown;
}

export interface LqlSpan {
  start: number;
  end: number;
}

export interface LqlDiagnosticLabel {
  span: LqlSpan;
  message?: string;
}

export interface LqlDiagnostic {
  code?: string;
  severity?: string;
  message: string;
  primary_span?: LqlSpan | null;
  labels?: LqlDiagnosticLabel[];
}

export interface LqlCheckResult {
  ok: boolean;
  diagnostics: LqlDiagnostic[];
}

export interface CheckLqlOptions {
  parameters?: Record<string, LqlQueryValue>;
  limit?: number;
  connection?: string;
  signal?: AbortSignal;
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
  signal?: AbortSignal,
): Promise<QueryResult> {
  try {
    const body: Record<string, unknown> = {
      query,
      parameters,
      limit: normalizeLimit(limit, 1000),
    };
    if (connection) body.connection = connection;
    const result = await (signal
      ? postJSON<{ columns?: string[]; rows?: Record<string, unknown>[]; duration_ms?: number }>(
          "/lql/query",
          body,
          { signal }
        )
      : postJSON<{ columns?: string[]; rows?: Record<string, unknown>[]; duration_ms?: number }>(
          "/lql/query",
          body
        ));
    return {
      columns: result.columns || [],
      rows: (result.rows || []).map(normalizeQueryRow),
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

export async function checkLqlQuery(
  query: string,
  options: CheckLqlOptions = {},
): Promise<LqlCheckResult> {
  const { parameters = {}, limit = 1000, connection, signal } = options;
  const body: Record<string, unknown> = {
    query,
    parameters,
    limit: normalizeLimit(limit, 1000),
  };
  if (connection) body.connection = connection;
  const result = await postJSON<{ ok?: boolean; diagnostics?: LqlDiagnostic[] }>(
    "/lql/check",
    body,
    signal ? { signal } : undefined,
  );
  return {
    ok: Boolean(result.ok),
    diagnostics: Array.isArray(result.diagnostics) ? result.diagnostics : [],
  };
}

export async function listDatabaseConnections(signal?: AbortSignal): Promise<DatabaseConnectionSummary[]> {
  const result = await fetchJSON<{ connections?: DatabaseConnectionSummary[] }>(
    "/database/connections",
    signal ? { signal } : undefined
  );
  return result.connections || [];
}

export async function testDatabaseConnection(
  name: string,
  signal?: AbortSignal
): Promise<DatabaseConnectionTestResult> {
  try {
    return await postJSON<DatabaseConnectionTestResult>(
      `/database/connections/${encodeURIComponent(name)}/test`,
      {},
      signal ? { signal } : undefined
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) {
      try {
        const parsed = JSON.parse(error.body) as Partial<DatabaseConnectionTestResult>;
        if (typeof parsed === "object" && parsed !== null && typeof parsed.healthy === "boolean") {
          return {
            connection: typeof parsed.connection === "string" ? parsed.connection : name,
            backend: typeof parsed.backend === "string" ? parsed.backend : "unknown",
            healthy: parsed.healthy,
            duration_ms: typeof parsed.duration_ms === "number" ? parsed.duration_ms : 0,
            error: typeof parsed.error === "string" ? parsed.error : undefined,
          };
        }
      } catch {
        // Fall through to rethrow original ApiError when body is not structured JSON
      }
    }
    throw error;
  }
}

export async function queryDatabase(
  query: string,
  parameters: Record<string, LqlQueryValue> = {},
  limit = 1000,
  connection?: string,
  signal?: AbortSignal
): Promise<DatabaseQueryResult> {
  const body: Record<string, unknown> = {
    query,
    parameters,
    limit: normalizeLimit(limit, 1000),
  };
  if (connection) body.connection = connection;
  return postJSON<DatabaseQueryResult>("/database/query", body, signal ? { signal } : undefined);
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

export async function searchTraces(
  filters: TraceSearchFilters = {},
  signal?: AbortSignal
): Promise<QueryResult> {
  const limit = normalizePositive(filters.limit ?? 25, 25, 100);
  return queryLqlEvents(buildTraceSearchQuery({ ...filters, limit }), {}, limit, undefined, signal);
}

export async function getTraceEvents(traceId: string, signal?: AbortSignal): Promise<QueryResult> {
  return queryLqlEvents(
    `from events | where trace_id = ${lqlStringLiteral(traceId)} | sort timestamp asc | take 500`,
    {},
    500,
    undefined,
    signal
  );
}

export async function getServiceEvents(service: string, limit = 100, signal?: AbortSignal): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  return queryLqlEvents(
    `from events | where service = ${lqlStringLiteral(service)} | sort timestamp desc | take ${normalized}`,
    {},
    normalized,
    undefined,
    signal
  );
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === "object" &&
    value !== null &&
    "aborted" in value &&
    typeof (value as AbortSignal).addEventListener === "function"
  );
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
  timeRangeOrSignal?: TimeRange | string | AbortSignal,
  signal?: AbortSignal,
): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  const resolvedSignal = isAbortSignal(timeRangeOrSignal) ? timeRangeOrSignal : signal;
  const timeRange = isAbortSignal(timeRangeOrSignal) ? undefined : timeRangeOrSignal;
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | where level = "error" or level = "fatal" | sort timestamp desc | take ${normalized}`,
    parameters,
    normalized,
    undefined,
    resolvedSignal
  );
}

export async function getErrorGroups(
  params: ErrorGroupQueryParams = {},
  signal?: AbortSignal,
): Promise<QueryResult> {
  const limit = normalizePositive(params.limit ?? 200, 200, 1000);
  const query = buildErrorGroupsLql({ ...params, limit });
  return queryLqlEvents(query, {}, limit, undefined, signal);
}

export async function getErrorOccurrences(
  group: Pick<NormalizedErrorGroup, "service" | "raw_error_type" | "raw_error_code">,
  params: Pick<ErrorGroupQueryParams, "environment" | "timeWindow"> = {},
  limit = 50,
  signal?: AbortSignal,
): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 50, 50);
  const query = buildErrorOccurrencesLql(group, params, normalized);
  return queryLqlEvents(query, {}, normalized, undefined, signal);
}

export async function getEventById(eventId: string, signal?: AbortSignal): Promise<QueryResult> {
  return queryLqlEvents(
    `from events | where event_id = ${lqlStringLiteral(eventId)} | take 1`,
    {},
    1,
    undefined,
    signal
  );
}

export async function getRecentEvents(limit = 50, signal?: AbortSignal): Promise<QueryResult> {
  const normalized = normalizeLimit(limit, 50);
  return queryLqlEvents(
    `from events | sort timestamp desc | take ${normalized}`,
    {},
    normalized,
    undefined,
    signal
  );
}

export async function getEventsOverTime(
  timeRangeOrInterval: TimeRange | string | number = DEFAULT_TIME_RANGE,
  binSizeOrHours?: string | number | AbortSignal,
  signal?: AbortSignal,
): Promise<QueryResult> {
  let resolvedSignal = signal;
  let resolvedTimeRange: TimeRange | string;
  let validatedBin: string;

  if (typeof timeRangeOrInterval === "number") {
    const interval = normalizePositive(timeRangeOrInterval, 5, 1440);
    const normalizedHours =
      typeof binSizeOrHours === "number" ? normalizePositive(binSizeOrHours, 24, 720) : 24;
    if (isAbortSignal(binSizeOrHours)) {
      resolvedSignal = binSizeOrHours;
    }
    resolvedTimeRange = `${normalizedHours}h`;
    validatedBin = `${interval}m`;
  } else {
    resolvedTimeRange = timeRangeOrInterval;
    if (isAbortSignal(binSizeOrHours)) {
      resolvedSignal = binSizeOrHours;
      validatedBin = getTimeRangeBin(resolvedTimeRange);
    } else {
      const binSize = typeof binSizeOrHours === "string" ? binSizeOrHours : undefined;
      validatedBin = binSize ? requireLqlDuration(binSize) : getTimeRangeBin(resolvedTimeRange);
    }
  }

  const { clause, parameters } = buildTimeRangeClause(resolvedTimeRange);
  return queryLqlEvents(
    `from events${clause} | summarize event_count = count() by bin(timestamp, ${validatedBin}) | sort bin asc`,
    parameters,
    1000,
    undefined,
    resolvedSignal
  );
}

export async function getTopServices(
  limit = 10,
  timeRangeOrSignal?: TimeRange | string | AbortSignal,
  signal?: AbortSignal,
): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const resolvedSignal = isAbortSignal(timeRangeOrSignal) ? timeRangeOrSignal : signal;
  const timeRange = isAbortSignal(timeRangeOrSignal) ? undefined : timeRangeOrSignal;
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | summarize event_count = count() by service | sort event_count desc | take ${normalized}`,
    parameters,
    normalized,
    undefined,
    resolvedSignal
  );
}

export async function getTopErrors(
  limit = 10,
  timeRangeOrSignal?: TimeRange | string | AbortSignal,
  signal?: AbortSignal,
): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const resolvedSignal = isAbortSignal(timeRangeOrSignal) ? timeRangeOrSignal : signal;
  const timeRange = isAbortSignal(timeRangeOrSignal) ? undefined : timeRangeOrSignal;
  const { clause, parameters } = buildTimeRangeClause(timeRange);
  return queryLqlEvents(
    `from events${clause} | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take ${normalized}`,
    parameters,
    normalized,
    undefined,
    resolvedSignal
  );
}

export async function getErrorSummary(signal?: AbortSignal): Promise<QueryResult> {
  return queryLqlEvents(
    `from events | where level = "error" or level = "fatal" | summarize event_count = count()`,
    {},
    1,
    undefined,
    signal
  );
}

export async function getDistinctServices(signal?: AbortSignal): Promise<string[]> {
  const res = await queryLqlEvents("from events | distinct service | take 100", {}, 1000, undefined, signal);
  return res.rows.map((r) => String(r.service || r.distinct_service || "")).filter(Boolean);
}

export async function getDistinctEnvironments(signal?: AbortSignal): Promise<string[]> {
  const res = await queryLqlEvents("from events | distinct environment | take 50", {}, 1000, undefined, signal);
  return res.rows.map((r) => String(r.environment || r.distinct_environment || "")).filter(Boolean);
}
