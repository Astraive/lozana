import { getServiceName } from "@/lib/events/normalize";
import { lqlStringLiteral } from "@/lib/lql/query-contract";
import { DEFAULT_TIME_RANGE, type TimeRange } from "@/lib/time-range";

export const ERROR_TRENDS_LIMIT = 1000;

export type ErrorGroupTriageStatus = "unresolved" | "resolved" | "ignored";

export interface ErrorGroupTriageRecord {
  fingerprint: string;
  status: ErrorGroupTriageStatus;
  assignee?: string;
  resolved_at?: string;
  updated_at?: string;
}

export interface ErrorKpiQueryParams {
  timeRange?: TimeRange;
  service?: string;
  environment?: string;
  timeWindow?: string;
}

export interface ErrorGroupQueryParams extends ErrorKpiQueryParams {
  limit?: number;
}

export interface ErrorKpiSummary {
  totalErrors: number;
  distinctErrorTypes: number;
  failingServices: number;
}

const VALID_TIME_WINDOWS = new Set(["5m", "15m", "1h", "6h", "24h", "7d", "30d"]);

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

export interface ErrorGroup {
  fingerprint: string;
  service: string;
  error_type: string;
  error_code: string;
  raw_error_type: string | null;
  raw_error_code: string | null;
  message_pattern: string;
  count: number;
  first_seen: string;
  last_seen: string;
}

export interface EffectiveTriageState {
  status: ErrorGroupTriageStatus;
  storedStatus: ErrorGroupTriageStatus;
  isRegressed: boolean;
  assignee: string;
  resolved_at: string | null;
  updated_at: string | null;
}

export interface ErrorGroupWithTriage extends ErrorGroup {
  triage: EffectiveTriageState;
  sparkline: number[];
}

export interface NormalizedErrorOccurrence {
  event_id: string;
  timestamp: string;
  service: string;
  error_type: string;
  error_code: string;
  error_message: string;
  error_stack: string | null;
  trace_id: string | null;
  incident_id: string | null;
  raw: Record<string, unknown>;
}

const DEFAULT_ERROR_TYPE = "UnhandledException";
const DEFAULT_ERROR_CODE = "ERR_500";
const DEFAULT_ERROR_MESSAGE = "An unexpected error occurred";

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getNestedErrorObject(row: Record<string, unknown>): Record<string, unknown> | null {
  if (row.error && typeof row.error === "object" && !Array.isArray(row.error)) {
    return row.error as Record<string, unknown>;
  }
  return null;
}

export function extractRawErrorType(row: Record<string, unknown>): string | null {
  const nested = getNestedErrorObject(row);
  return (
    nonEmptyString(row["error.type"]) ??
    nonEmptyString(nested?.type) ??
    nonEmptyString(row.error_type)
  );
}

export function extractRawErrorCode(row: Record<string, unknown>): string | null {
  const nested = getNestedErrorObject(row);
  return (
    nonEmptyString(row["error.code"]) ??
    nonEmptyString(nested?.code) ??
    nonEmptyString(row.error_code)
  );
}

export function extractErrorMessage(row: Record<string, unknown>): string {
  const nested = getNestedErrorObject(row);
  return (
    nonEmptyString(row["error.message"]) ??
    nonEmptyString(nested?.message) ??
    nonEmptyString(row.error_message) ??
    nonEmptyString(row.message) ??
    DEFAULT_ERROR_MESSAGE
  );
}

export function extractErrorStack(row: Record<string, unknown>): string | null {
  const nested = getNestedErrorObject(row);
  return (
    nonEmptyString(row["error.stack"]) ??
    nonEmptyString(nested?.stack) ??
    nonEmptyString(row.error_stack)
  );
}

export function extractTraceId(row: Record<string, unknown>): string | null {
  return nonEmptyString(row.trace_id);
}

export function extractIncidentId(row: Record<string, unknown>): string | null {
  return nonEmptyString(row.incident_id);
}

export function buildErrorFingerprint(
  service: string,
  errorType: string,
  errorCode: string,
): string {
  return `${service}::${errorType}::${errorCode}`;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

function pickEarlierTimestamp(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (Number.isNaN(aMs)) return b;
  if (Number.isNaN(bMs)) return a;
  return aMs <= bMs ? a : b;
}

function pickLaterTimestamp(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (Number.isNaN(aMs)) return b;
  if (Number.isNaN(bMs)) return a;
  return aMs >= bMs ? a : b;
}

/**
 * Normalize server-aggregated LQL `summarize` rows into deduplicated ErrorGroup
 * records. Handles both canonical (`error.type`, `error.code`) and legacy
 * (`error_type`, `error_code`) field names.
 */
export function normalizeErrorGroupRows(rows: Record<string, unknown>[]): ErrorGroup[] {
  const map = new Map<string, ErrorGroup>();

  for (const row of rows) {
    const service = nonEmptyString(getServiceName(row.service)) ?? "unknown";
    const rawType = extractRawErrorType(row);
    const rawCode = extractRawErrorCode(row);
    const errorType = rawType ?? DEFAULT_ERROR_TYPE;
    const errorCode = rawCode ?? DEFAULT_ERROR_CODE;
    const fingerprint = buildErrorFingerprint(service, errorType, errorCode);

    const parsedCount = Number(row.event_count ?? row.count ?? 0);
    const count = Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 1;
    const firstSeen = nonEmptyString(row.first_seen) ?? nonEmptyString(row.timestamp) ?? "";
    const lastSeen = nonEmptyString(row.last_seen) ?? nonEmptyString(row.timestamp) ?? firstSeen;
    const messagePattern =
      nonEmptyString(row["error.message"]) ??
      nonEmptyString(row.error_message) ??
      nonEmptyString(row.message) ??
      `${errorType} (${errorCode}) in ${service}`;

    const existing = map.get(fingerprint);
    if (!existing) {
      map.set(fingerprint, {
        fingerprint,
        service,
        error_type: errorType,
        error_code: errorCode,
        raw_error_type: rawType,
        raw_error_code: rawCode,
        message_pattern: messagePattern,
        count,
        first_seen: firstSeen,
        last_seen: lastSeen,
      });
    } else {
      existing.count += count;
      existing.first_seen = pickEarlierTimestamp(existing.first_seen, firstSeen);
      existing.last_seen = pickLaterTimestamp(existing.last_seen, lastSeen);
      if (!existing.raw_error_type && rawType) existing.raw_error_type = rawType;
      if (!existing.raw_error_code && rawCode) existing.raw_error_code = rawCode;
    }
  }

  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

/**
 * Build per-fingerprint sparkline series from binned LQL trend rows.
 * All groups share the same ordered time-bucket x-axis so sparklines are
 * directly comparable across rows.
 */
export function buildSparklineMap(
  trendRows: Record<string, unknown>[],
  maxBuckets = 12,
): Map<string, number[]> {
  const binSet = new Set<string>();
  const perGroup = new Map<string, Map<string, number>>();

  for (const row of trendRows) {
    const bin = nonEmptyString(row.bin) ?? nonEmptyString(row.bucket) ?? nonEmptyString(row.time);
    if (!bin) continue;

    const service = nonEmptyString(getServiceName(row.service)) ?? "unknown";
    const errorType = extractRawErrorType(row) ?? DEFAULT_ERROR_TYPE;
    const errorCode = extractRawErrorCode(row) ?? DEFAULT_ERROR_CODE;
    const fp = buildErrorFingerprint(service, errorType, errorCode);

    const parsedCount = Number(row.event_count ?? row.count ?? 0);
    const count = Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 0;

    binSet.add(bin);
    let buckets = perGroup.get(fp);
    if (!buckets) {
      buckets = new Map<string, number>();
      perGroup.set(fp, buckets);
    }
    buckets.set(bin, (buckets.get(bin) ?? 0) + count);
  }

  const orderedBins = Array.from(binSet).sort((a, b) => {
    const aMs = parseTimestampMs(a);
    const bMs = parseTimestampMs(b);
    if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) return aMs - bMs;
    return a.localeCompare(b);
  });

  const slicedBins =
    orderedBins.length > maxBuckets
      ? orderedBins.slice(orderedBins.length - maxBuckets)
      : orderedBins;

  const result = new Map<string, number[]>();
  for (const [fp, buckets] of perGroup.entries()) {
    result.set(
      fp,
      slicedBins.map((bin) => buckets.get(bin) ?? 0),
    );
  }
  return result;
}

export interface TrendTimestampBounds {
  firstSeen: string;
  lastSeen: string;
}

/**
 * Derive per-fingerprint earliest and latest non-empty bin timestamps from
 * binned LQL trend rows when the summary query cannot compute min/max on
 * non-numeric timestamp columns.
 */
export function buildTrendTimestampBounds(
  trendRows: Record<string, unknown>[],
): Map<string, TrendTimestampBounds> {
  const result = new Map<string, TrendTimestampBounds>();

  for (const row of trendRows) {
    const bin = nonEmptyString(row.bin) ?? nonEmptyString(row.bucket) ?? nonEmptyString(row.time);
    if (!bin) continue;

    const parsedCount = Number(row.event_count ?? row.count ?? 0);
    if (!Number.isFinite(parsedCount) || parsedCount <= 0) continue;

    const service = nonEmptyString(getServiceName(row.service)) ?? "unknown";
    const errorType = extractRawErrorType(row) ?? DEFAULT_ERROR_TYPE;
    const errorCode = extractRawErrorCode(row) ?? DEFAULT_ERROR_CODE;
    const fp = buildErrorFingerprint(service, errorType, errorCode);

    const existing = result.get(fp);
    if (!existing) {
      result.set(fp, { firstSeen: bin, lastSeen: bin });
    } else {
      existing.firstSeen = pickEarlierTimestamp(existing.firstSeen, bin);
      existing.lastSeen = pickLaterTimestamp(existing.lastSeen, bin);
    }
  }

  return result;
}

/**
 * Determine effective triage status with automatic regression detection.
 * If a group was marked `resolved` at `resolved_at`, and `last_seen` is
 * strictly newer than `resolved_at`, it automatically returns to `unresolved`
 * with `isRegressed = true`.
 */
export function resolveEffectiveTriage(
  record: ErrorGroupTriageRecord | undefined,
  lastSeen: string,
): EffectiveTriageState {
  const storedStatus: ErrorGroupTriageStatus = record?.status ?? "unresolved";
  const assignee = record?.assignee?.trim() ?? "";
  const resolvedAt = nonEmptyString(record?.resolved_at);
  const updatedAt = nonEmptyString(record?.updated_at);

  if (storedStatus === "resolved" && resolvedAt && lastSeen) {
    const lastSeenMs = parseTimestampMs(lastSeen);
    const resolvedAtMs = parseTimestampMs(resolvedAt);
    if (!Number.isNaN(lastSeenMs) && !Number.isNaN(resolvedAtMs) && lastSeenMs > resolvedAtMs) {
      return {
        status: "unresolved",
        storedStatus,
        isRegressed: true,
        assignee,
        resolved_at: resolvedAt,
        updated_at: updatedAt,
      };
    }
  }

  return {
    status: storedStatus,
    storedStatus,
    isRegressed: false,
    assignee,
    resolved_at: resolvedAt,
    updated_at: updatedAt,
  };
}

export function normalizeErrorOccurrence(row: Record<string, unknown>): NormalizedErrorOccurrence {
  const service = nonEmptyString(getServiceName(row.service)) ?? "unknown";
  const errorType = extractRawErrorType(row) ?? DEFAULT_ERROR_TYPE;
  const errorCode = extractRawErrorCode(row) ?? DEFAULT_ERROR_CODE;
  return {
    event_id: nonEmptyString(row.event_id) ?? "",
    timestamp: nonEmptyString(row.timestamp) ?? "",
    service,
    error_type: errorType,
    error_code: errorCode,
    error_message: extractErrorMessage(row),
    error_stack: extractErrorStack(row),
    trace_id: extractTraceId(row),
    incident_id: extractIncidentId(row),
    raw: row,
  };
}

function errorFilterPredicates(params: ErrorKpiQueryParams = {}): string[] {
  const predicates: string[] = ['(level = "error" or level = "fatal")'];

  if (params.timeRange) {
    if (params.timeRange.type === "absolute") {
      predicates.push(
        `timestamp >= ${lqlStringLiteral(params.timeRange.from)} and timestamp <= ${lqlStringLiteral(params.timeRange.to)}`,
      );
    } else {
      predicates.push(`timestamp >= ago(${params.timeRange.preset})`);
    }
  } else {
    const timeWindow = params.timeWindow ?? DEFAULT_TIME_RANGE.preset;
    if (timeWindow !== "all" && VALID_TIME_WINDOWS.has(timeWindow)) {
      predicates.push(`timestamp >= ago(${timeWindow})`);
    }
  }

  const service = params.service?.trim();
  if (service && service !== "all") {
    predicates.push(`service = ${lqlStringLiteral(service)}`);
  }

  const environment = params.environment?.trim();
  if (environment && environment !== "all") {
    predicates.push(`environment = ${lqlStringLiteral(environment)}`);
  }

  return predicates;
}

/** Builds the grouped query using the same escaped predicates as the KPI query. */
export function buildErrorGroupsLql(params: ErrorGroupQueryParams = {}): string {
  return (
    `from events | where ${errorFilterPredicates(params).join(" and ")}` +
    ` | summarize event_count = count() by service, error.type, error.code` +
    ` | sort event_count desc`
  );
}

export function buildErrorKpiSummaryLql(params: ErrorKpiQueryParams = {}): string {
  return (
    `from events | where ${errorFilterPredicates(params).join(" and ")}` +
    ` | summarize total_errors = count(), distinct_error_types = dcount(error.type), failing_services = dcount(service)`
  );
}
