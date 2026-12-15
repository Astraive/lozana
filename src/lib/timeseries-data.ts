/**
 * Nullish-safe finite number parser.
 * Preserves `0` and numeric strings like `"0"` or `"42.5"`.
 * Rejects `null`, `undefined`, booleans, empty/whitespace strings, NaN, and Infinity.
 */
export function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Value columns a time-series query can emit, in priority order.
 *
 * Known column names are checked first so a query returning several metrics
 * resolves deterministically regardless of object key insertion order.
 * Unaliased LQL aggregates (`sum`, `avg`, `min`, `max`, `p50_*`, `p95_*`,
 * `p99_*`, `percentile_*`, `dcount_*`) and any remaining finite numeric metric
 * columns are supported as a nullish-safe fallback.
 */
const VALUE_FIELDS = [
  "event_count",
  "count_",
  "count",
  "value",
  "p95_duration_ms",
  "p99_duration_ms",
  "duration_ms",
] as const;

const UNALIASED_AGGREGATE_FIELDS = ["sum", "avg", "min", "max"] as const;
const UNALIASED_AGGREGATE_PREFIXES = ["p50_", "p95_", "p99_", "percentile_", "dcount_"] as const;
const NON_METRIC_FIELDS = new Set([
  "bin",
  "bin_timestamp",
  "timestamp",
  "time",
  "service",
  "status_code",
  "http_status",
  "route",
  "level",
  "event_id",
  "trace_id",
  "span_id",
]);

const TIMESTAMP_FIELDS = ["bin", "bin_timestamp", "timestamp"] as const;
const SERVICE_FIELDS = ["service", "status_code"] as const;

/**
 * First field whose value is neither `undefined` nor `null`. Unlike `||`, this
 * preserves falsy-but-present values such as `0`, `""` and `false`.
 */
function firstPresent(row: Record<string, unknown>, fields: readonly string[]): unknown {
  for (const field of fields) {
    const candidate = row[field];
    if (candidate !== undefined && candidate !== null) return candidate;
  }
  return undefined;
}

function findFallbackMetricValue(row: Record<string, unknown>): unknown {
  const known = firstPresent(row, VALUE_FIELDS);
  if (known !== undefined) return known;

  const unaliased = firstPresent(row, UNALIASED_AGGREGATE_FIELDS);
  if (unaliased !== undefined) return unaliased;

  const keys = Object.keys(row);
  for (const key of keys) {
    if (UNALIASED_AGGREGATE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      const candidate = row[key];
      if (candidate !== undefined && candidate !== null) return candidate;
    }
  }

  for (const key of keys) {
    if (NON_METRIC_FIELDS.has(key)) continue;
    const candidate = row[key];
    if (toFiniteNumber(candidate) !== undefined) return candidate;
  }

  return undefined;
}

/**
 * Resolve the single numeric metric for a row.
 *
 * When `valueField` is supplied (from a panel's visualization config) it pins
 * one explicit metric, so a query returning several metrics (e.g. counts and
 * latency percentiles) never has its metric types silently mixed. Without it,
 * known value columns, unaliased LQL aggregates, and finite numeric columns
 * are checked in priority order while preserving `0`.
 */
export function resolveMetricValue(row: Record<string, unknown>, valueField?: string): number {
  const raw = valueField ? row[valueField] : findFallbackMetricValue(row);
  return toFiniteNumber(raw) ?? 0;
}

export type TimeSeriesPoint = {
  timestamp: string;
  value: number;
  service: string;
};

/** Map query rows into the normalized shape consumed by TimeSeriesChart. */
export function buildTimeSeriesData(
  rows: Record<string, unknown>[],
  valueField?: string,
): TimeSeriesPoint[] {
  return rows.map((row) => ({
    timestamp: String(firstPresent(row, TIMESTAMP_FIELDS) ?? ""),
    value: resolveMetricValue(row, valueField),
    service: String(firstPresent(row, SERVICE_FIELDS) ?? "series"),
  }));
}
