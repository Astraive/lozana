import { lqlStringLiteral } from "@/lib/lql/query-contract";
import { getServiceName } from "@/lib/events/normalize";

export type ErrorTimeWindow = "1h" | "6h" | "24h" | "7d" | "30d" | "all";
export type ErrorSortBy = "count" | "last_seen" | "first_seen";

export interface ErrorGroupQueryParams {
  service?: string;
  environment?: string;
  timeWindow?: ErrorTimeWindow;
  sortBy?: ErrorSortBy;
  limit?: number;
}

export type ErrorKpiQueryParams = Pick<ErrorGroupQueryParams, "service" | "environment" | "timeWindow">;

export interface ErrorKpiSummary {
  totalErrors: number;
  distinctErrorTypes: number;
  failingServices: number;
}

export function parseErrorKpiSummary(row?: Record<string, unknown>): ErrorKpiSummary | undefined {
  function count(value: unknown): number | undefined {
    const parsed = typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : value;
    return typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed >= 0
      ? parsed
      : undefined;
  }

  const totalErrors = count(row?.total_errors);
  const distinctErrorTypes = count(row?.distinct_error_types);
  const failingServices = count(row?.failing_services);
  if (
    totalErrors === undefined ||
    distinctErrorTypes === undefined ||
    failingServices === undefined ||
    distinctErrorTypes > totalErrors ||
    failingServices > totalErrors
  ) {
    return undefined;
  }
  return { totalErrors, distinctErrorTypes, failingServices };
}

// Grouped queries return these canonical columns. COUNT(DISTINCT) ignores SQL NULL,
// but does not trim values or turn missing types/services into display placeholders.
export function countLoadedErrorKpiValues(
  rows: Record<string, unknown>[],
  column: "error.type" | "service",
): number {
  const values = new Set<string>();
  for (const row of rows) {
    const value = row[column];
    if (typeof value === "string") values.add(value);
  }
  return values.size;
}

export interface NormalizedErrorGroup {
  fingerprint: string;
  service: string;
  error_type: string;
  error_code: string;
  /** Empty string when the underlying event had no canonical/legacy error type. */
  raw_error_type: string;
  /** Empty string when the underlying event had no canonical/legacy error code. */
  raw_error_code: string;
  message_pattern: string;
  count: number;
  first_seen: string;
  last_seen: string;
}

export interface NormalizedErrorOccurrence {
  event_id: string;
  timestamp: string;
  service: string;
  environment: string;
  release: string;
  route: string;
  path: string;
  method: string;
  status_code?: number;
  http_status?: number;
  user: string;
  tenant: string;
  trace_id: string;
  incident_id: string;
  error_type: string;
  error_code: string;
  error_message: string;
  error_stack: string;
  raw: Record<string, unknown>;
}

const VALID_TIME_WINDOWS = new Set<ErrorTimeWindow>(["1h", "6h", "24h", "7d", "30d", "all"]);

function asNonEmptyString(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function asOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function formatPrincipal(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const preferred =
      asNonEmptyString(obj.id) ||
      asNonEmptyString(obj.email) ||
      asNonEmptyString(obj.name) ||
      asNonEmptyString(obj.slug);
    if (preferred) return preferred;
    try {
      return JSON.stringify(obj);
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Extracts a canonical dotted field (`error.<field>`), falling back to a nested
 * `error` object (`error.<field>`) and finally to legacy flat fields (`error_<field>`).
 */
export function extractCanonicalErrorField(
  row: Record<string, unknown>,
  field: "type" | "code" | "message" | "stack",
): string {
  const dotted = asNonEmptyString(row[`error.${field}`]);
  if (dotted) return dotted;

  const nestedObj = row.error && typeof row.error === "object"
    ? (row.error as Record<string, unknown>)
    : undefined;
  if (nestedObj) {
    const nested = asNonEmptyString(nestedObj[field]);
    if (nested) return nested;
  }

  return asNonEmptyString(row[`error_${field}`]);
}

function parseTimestampMs(ts: string): number {
  if (!ts) return Number.NaN;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

function earlierTimestamp(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (Number.isNaN(aMs)) return b;
  if (Number.isNaN(bMs)) return a;
  return aMs <= bMs ? a : b;
}

function laterTimestamp(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (Number.isNaN(aMs)) return b;
  if (Number.isNaN(bMs)) return a;
  return aMs >= bMs ? a : b;
}

export function normalizeErrorGroups(
  rows: Record<string, unknown>[],
  sortBy: ErrorSortBy = "count",
): NormalizedErrorGroup[] {
  const map = new Map<string, NormalizedErrorGroup>();

  for (const row of rows) {
    const rawType = extractCanonicalErrorField(row, "type");
    const rawCode = extractCanonicalErrorField(row, "code");
    const errorType = rawType || "UnhandledException";
    const errorCode = rawCode || "ERR_500";
    const service = getServiceName(row.service, "unknown");
    const message =
      extractCanonicalErrorField(row, "message") ||
      asNonEmptyString(row.sample_message) ||
      asNonEmptyString(row.fallback_message) ||
      asNonEmptyString(row.message) ||
      "An unexpected error occurred";

    const parsedCount = asOptionalNumber(row.event_count ?? row.count);
    const count = parsedCount !== undefined ? Math.max(0, Math.trunc(parsedCount)) : 1;

    const firstSeen =
      asNonEmptyString(row.first_seen) ||
      asNonEmptyString(row.min_timestamp) ||
      asNonEmptyString(row.timestamp);
    const lastSeen =
      asNonEmptyString(row.last_seen) ||
      asNonEmptyString(row.max_timestamp) ||
      asNonEmptyString(row.timestamp) ||
      firstSeen;

    const fingerprint = `${service}::${errorType}::${errorCode}`;
    const existing = map.get(fingerprint);

    if (!existing) {
      map.set(fingerprint, {
        fingerprint,
        service,
        error_type: errorType,
        error_code: errorCode,
        raw_error_type: rawType,
        raw_error_code: rawCode,
        message_pattern: message,
        count,
        first_seen: firstSeen,
        last_seen: lastSeen,
      });
    } else {
      existing.count += count;
      existing.first_seen = earlierTimestamp(existing.first_seen, firstSeen);
      existing.last_seen = laterTimestamp(existing.last_seen, lastSeen);
      if (
        existing.message_pattern === "An unexpected error occurred" &&
        message !== "An unexpected error occurred"
      ) {
        existing.message_pattern = message;
      }
    }
  }

  return sortErrorGroups(Array.from(map.values()), sortBy);
}

export function sortErrorGroups(
  groups: NormalizedErrorGroup[],
  sortBy: ErrorSortBy,
): NormalizedErrorGroup[] {
  return [...groups].sort((a, b) => {
    if (sortBy === "last_seen") {
      const diff = (parseTimestampMs(b.last_seen) || 0) - (parseTimestampMs(a.last_seen) || 0);
      if (diff !== 0) return diff;
    } else if (sortBy === "first_seen") {
      const diff = (parseTimestampMs(b.first_seen) || 0) - (parseTimestampMs(a.first_seen) || 0);
      if (diff !== 0) return diff;
    }
    return b.count - a.count;
  });
}

export function normalizeErrorOccurrence(row: Record<string, unknown>): NormalizedErrorOccurrence {
  const httpObj =
    row.http && typeof row.http === "object" ? (row.http as Record<string, unknown>) : undefined;
  const deploymentObj =
    row.deployment && typeof row.deployment === "object"
      ? (row.deployment as Record<string, unknown>)
      : undefined;

  const errorType = extractCanonicalErrorField(row, "type") || "UnhandledException";
  const errorCode = extractCanonicalErrorField(row, "code") || "ERR_500";
  const errorMessage =
    extractCanonicalErrorField(row, "message") ||
    asNonEmptyString(row.message) ||
    "An unexpected error occurred";
  const errorStack = extractCanonicalErrorField(row, "stack");

  const statusCode = asOptionalNumber(row.status_code ?? httpObj?.status_code);
  const httpStatus = asOptionalNumber(row.http_status ?? httpObj?.status);

  return {
    event_id: asNonEmptyString(row.event_id),
    timestamp: asNonEmptyString(row.timestamp),
    service: getServiceName(row.service, "unknown"),
    environment: asNonEmptyString(row.environment) || asNonEmptyString(deploymentObj?.environment),
    release: asNonEmptyString(row.release) || asNonEmptyString(row.version),
    route: asNonEmptyString(row.route) || asNonEmptyString(httpObj?.route),
    path: asNonEmptyString(row.path) || asNonEmptyString(httpObj?.path),
    method: asNonEmptyString(row.method) || asNonEmptyString(httpObj?.method),
    status_code: statusCode,
    http_status: httpStatus,
    user: formatPrincipal(row.user ?? row["user.id"] ?? row["user.email"]),
    tenant: formatPrincipal(row.tenant ?? row["tenant.id"] ?? row["tenant.name"]),
    trace_id: asNonEmptyString(row.trace_id),
    incident_id: asNonEmptyString(row.incident_id),
    error_type: errorType,
    error_code: errorCode,
    error_message: errorMessage,
    error_stack: errorStack,
    raw: row,
  };
}

function errorFilterPredicates(params: ErrorKpiQueryParams): string[] {
  const predicates: string[] = ['(level = "error" or level = "fatal")'];

  const timeWindow = params.timeWindow ?? "24h";
  if (timeWindow !== "all" && VALID_TIME_WINDOWS.has(timeWindow)) {
    predicates.push(`timestamp >= ago(${timeWindow})`);
  }

  const service = params.service?.trim();
  if (service) {
    predicates.push(`service = ${lqlStringLiteral(service)}`);
  }

  const environment = params.environment?.trim();
  if (environment) {
    predicates.push(`environment = ${lqlStringLiteral(environment)}`);
  }

  return predicates;
}

/** Builds the grouped query using the same escaped predicates as the KPI query. */
export function buildErrorGroupsLql(params: ErrorGroupQueryParams = {}): string {
  return (
    `from events | where ${errorFilterPredicates(params).join(" and ")}` +
    ` | summarize event_count = count() by service, error.type` +
    ` | sort event_count desc`
  );
}

export function buildErrorKpiSummaryLql(params: ErrorKpiQueryParams = {}): string {
  return (
    `from events | where ${errorFilterPredicates(params).join(" and ")}` +
    ` | summarize total_errors = count(), distinct_error_types = dcount(error.type), failing_services = dcount(service)`
  );
}

/**
 * Builds the on-demand LQL query that loads up to 50 recent occurrences for a selected error group.
 */
export function buildErrorOccurrencesLql(
  group: Pick<NormalizedErrorGroup, "service" | "raw_error_type" | "raw_error_code">,
  params: Pick<ErrorGroupQueryParams, "environment" | "timeWindow"> = {},
  limit = 50,
): string {
  const predicates: string[] = ['(level = "error" or level = "fatal")'];

  const timeWindow = params.timeWindow ?? "24h";
  if (timeWindow !== "all" && VALID_TIME_WINDOWS.has(timeWindow)) {
    predicates.push(`timestamp >= ago(${timeWindow})`);
  }

  predicates.push(`service = ${lqlStringLiteral(group.service)}`);

  const environment = params.environment?.trim();
  if (environment) {
    predicates.push(`environment = ${lqlStringLiteral(environment)}`);
  }

  if (group.raw_error_type) {
    predicates.push(`error.type = ${lqlStringLiteral(group.raw_error_type)}`);
  } else {
    predicates.push("isempty(error.type)");
  }

  if (group.raw_error_code) {
    predicates.push(`error.code = ${lqlStringLiteral(group.raw_error_code)}`);
  } else {
    predicates.push("isempty(error.code)");
  }

  const normalizedLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);

  return (
    `from events` +
    ` | where ${predicates.join(" and ")}` +
    ` | sort timestamp desc` +
    ` | take ${normalizedLimit}`
  );
}

/**
 * Formats an ISO timestamp into a full human-readable date and time string in UTC.
 * Never slices substrings like `.substring(11, 19)`.
 */
export function formatErrorTimestamp(
  timestamp: string,
  style: "compact" | "full" = "compact",
): string {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const month = months[date.getUTCMonth()];
  const day = String(date.getUTCDate()).padStart(2, "0");
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");

  if (style === "full") {
    return `${month} ${day}, ${year} ${hours}:${minutes}:${seconds} UTC`;
  }
  return `${month} ${day}, ${year} ${hours}:${minutes} UTC`;
}
