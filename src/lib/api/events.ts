import { postJSON, fetchJSON } from "./client";
import { ApiError } from "./errors";
import type { QueryResult } from "@/types/event";
import type {
  DatabaseConnectionSummary,
  DatabaseConnectionTestResult,
  DatabaseQueryResult,
} from "@/types/api";
import { lqlStringLiteral, requireLqlDuration } from "@/lib/lql/query-contract";
import { getTimeRangeBin } from "@/lib/time-range";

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


/** Explicit raw SQL helper for administrative callers. */
export async function queryEvents(sql: string): Promise<QueryResult> {
  const result = await postJSON<{ columns?: string[]; rows?: Record<string, unknown>[]; sql?: string; duration_ms?: number }>("/query", {
    query: sql,
  });
  return {
    columns: result.columns || [],
    rows: result.rows || [],
    sql: result.sql,
    duration_ms: result.duration_ms,
  };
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

export async function getTraceEvents(traceId: string): Promise<QueryResult> {
  return queryLqlEvents(`from events | where trace_id = ${lqlStringLiteral(traceId)} | sort timestamp asc | take 500`, {}, 500);
}

export async function getServiceEvents(service: string, limit = 100): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  return queryLqlEvents(`from events | where service = ${lqlStringLiteral(service)} | sort timestamp desc | take ${normalized}`, {}, normalized);
}

export async function getErrorEvents(limit = 100, timeRange?: string): Promise<QueryResult> {
  const normalized = normalizeLimit(limit);
  const timeClause = timeRange ? ` | where timestamp >= ago(${requireLqlDuration(timeRange)})` : "";
  return queryLqlEvents(
    `from events${timeClause} | where level = "error" or level = "fatal" | sort timestamp desc | take ${normalized}`,
    {},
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

export async function getEventsOverTime(timeRange = "1h", binSize?: string): Promise<QueryResult> {
  const validatedRange = requireLqlDuration(timeRange);
  const validatedBin = binSize ? requireLqlDuration(binSize) : getTimeRangeBin(validatedRange);
  return queryLqlEvents(
    `from events | where timestamp >= ago(${validatedRange}) | summarize event_count = count() by bin(timestamp, ${validatedBin}) | sort bin asc`,
    {},
    1000,
  );
}

export async function getTopServices(limit = 10, timeRange?: string): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const timeClause = timeRange ? ` | where timestamp >= ago(${requireLqlDuration(timeRange)})` : "";
  return queryLqlEvents(
    `from events${timeClause} | summarize event_count = count() by service | sort event_count desc | take ${normalized}`,
    {},
    normalized,
  );
}

export async function getTopErrors(limit = 10, timeRange?: string): Promise<QueryResult> {
  const normalized = normalizePositive(limit, 10, 100);
  const timeClause = timeRange ? ` | where timestamp >= ago(${requireLqlDuration(timeRange)})` : "";
  return queryLqlEvents(
    `from events${timeClause} | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take ${normalized}`,
    {},
    normalized,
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
