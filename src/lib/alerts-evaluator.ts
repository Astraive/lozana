import { queryLqlEvents } from "@/lib/api/events";
import {
  hasLqlTimestampFilter,
  scopeLqlQueryToWindow,
  type ScopedLqlQueryResult,
} from "@/lib/lql/query-contract";
import { resolveStatTargetKey } from "@/lib/stat-panel-values";
import type {
  AlertMonitor,
  MonitorEvaluationResult,
  MonitorOperator,
  MonitorWindow,
} from "@/types/alerts";
import type { QueryResult } from "@/types/event";

export const MAX_CONCURRENT_MONITOR_TESTS = 2;

const WINDOW_SUFFIX: Record<MonitorWindow, string> = {
  "1m": "/min",
  "5m": "/5min",
  "10m": "/10min",
  "15m": "/15min",
  "1h": "/1h",
  "24h": "/24h",
  none: "",
};

export const MONITOR_WINDOW_OPTIONS: { value: MonitorWindow; label: string }[] = [
  { value: "1m", label: "1 minute (/min)" },
  { value: "5m", label: "5 minutes (/5min)" },
  { value: "10m", label: "10 minutes (/10min)" },
  { value: "15m", label: "15 minutes (/15min)" },
  { value: "1h", label: "1 hour (/1h)" },
  { value: "24h", label: "24 hours (/24h)" },
  { value: "none", label: "No window (raw value)" },
];

export const MONITOR_OPERATOR_OPTIONS: { value: MonitorOperator; label: string }[] = [
  { value: ">", label: "> (greater than)" },
  { value: ">=", label: ">= (at least)" },
  { value: "<", label: "< (less than)" },
  { value: "<=", label: "<= (at most)" },
  { value: "=", label: "= (equals)" },
  { value: "!=", label: "!= (not equals)" },
];

export const MONITOR_INTERVAL_OPTIONS: { value: number; label: string }[] = [
  { value: 30, label: "Every 30s" },
  { value: 60, label: "Every 1m" },
  { value: 300, label: "Every 5m" },
  { value: 900, label: "Every 15m" },
  { value: 3600, label: "Every 1h" },
];

export { hasLqlTimestampFilter };

/**
 * Returns the time-scoped LQL query for a monitor without mutating its stored
 * query string.
 */
export function scopeMonitorQuery(
  query: string,
  window: MonitorWindow,
): ScopedLqlQueryResult {
  return scopeLqlQueryToWindow(query, window);
}

/**
 * Enforces a monitor's rolling time window in LQL by injecting
 * `| where timestamp >= ago(<window>)` after the `from <source>` stage when
 * `window` is not `"none"` and the query omits an explicit timestamp filter.
 */
export function applyMonitorWindow(query: string, window: MonitorWindow): string {
  return scopeLqlQueryToWindow(query, window).query;
}

export function formatInterval(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Every 1m";
  if (seconds < 60) return `Every ${seconds}s`;
  if (seconds % 3600 === 0) return `Every ${seconds / 3600}h`;
  if (seconds % 60 === 0) return `Every ${seconds / 60}m`;
  return `Every ${seconds}s`;
}

/** Human-readable label for a monitor's configured time window. */
export function formatWindowLabel(window: MonitorWindow): string {
  return window === "none" ? "All time" : `last ${window}`;
}

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractRowMetricValue(row: Record<string, unknown>): number | null {
  const targetKey = resolveStatTargetKey(row);
  if (targetKey) {
    const candidate = toFiniteNumber(row[targetKey]);
    if (candidate !== null) return candidate;
  }

  for (const val of Object.values(row)) {
    const candidate = toFiniteNumber(val);
    if (candidate !== null) return candidate;
  }

  return null;
}

function extractAllRowMetricValues(result: QueryResult): number[] {
  const rows = result.rows ?? [];
  const values: number[] = [];
  for (const row of rows) {
    if (row && typeof row === "object") {
      const candidate = extractRowMetricValue(row);
      if (candidate !== null) {
        values.push(candidate);
      }
    }
  }
  return values;
}

/**
 * Extracts a single numeric metric value from an LQL query result.
 *
 * - Empty result sets evaluate to `0`.
 * - Single-row or grouped aggregate queries (e.g. `summarize count()`) resolve
 *   their metric column via `resolveStatTargetKey`, falling back to the first
 *   finite numeric field in each row and returning the maximum value across rows.
 * - Multi-row or raw event queries without an aggregate column fall back to
 *   `result.rows.length` so filter-only LQL rules still produce a meaningful count.
 */
export function extractMonitorMetricValue(result: QueryResult): number {
  const rows = result.rows ?? [];
  if (rows.length === 0) return 0;

  const values = extractAllRowMetricValues(result);
  if (values.length > 0) {
    return Math.max(...values);
  }

  return rows.length;
}

/**
 * Evaluates all rows of an LQL query result against a monitor threshold so
 * grouped queries breach whenever any group crosses the threshold.
 */
export function evaluateMonitorResult(
  result: QueryResult,
  operator: MonitorOperator,
  threshold: number,
): { value: number; isBreaching: boolean } {
  const rows = result.rows ?? [];
  if (rows.length === 0) {
    return {
      value: 0,
      isBreaching: evaluateThreshold(0, operator, threshold),
    };
  }

  const values = extractAllRowMetricValues(result);
  if (values.length === 0) {
    const count = rows.length;
    return {
      value: count,
      isBreaching: evaluateThreshold(count, operator, threshold),
    };
  }

  const breachingValues = values.filter((val) =>
    evaluateThreshold(val, operator, threshold),
  );
  const pickRepresentative = (candidates: number[]): number => {
    if (operator === ">" || operator === ">=") {
      return Math.max(...candidates);
    }
    if (operator === "<" || operator === "<=") {
      return Math.min(...candidates);
    }
    return candidates[0];
  };

  if (breachingValues.length > 0) {
    return {
      value: pickRepresentative(breachingValues),
      isBreaching: true,
    };
  }

  return {
    value: pickRepresentative(values),
    isBreaching: false,
  };
}

/** Returns true when `value` breaches the monitor's threshold condition. */
export function evaluateThreshold(
  value: number,
  operator: MonitorOperator,
  threshold: number,
): boolean {
  switch (operator) {
    case ">":
      return value > threshold;
    case ">=":
      return value >= threshold;
    case "<":
      return value < threshold;
    case "<=":
      return value <= threshold;
    case "=":
      return value === threshold;
    case "!=":
      return value !== threshold;
  }
}

export function formatNumericValue(value: number): string {
  if (Number.isInteger(value)) {
    return value.toLocaleString();
  }
  return Number(value.toFixed(2)).toLocaleString();
}

export function formatThreshold(
  operator: MonitorOperator,
  threshold: number,
  window: MonitorWindow,
): string {
  return `${operator} ${formatNumericValue(threshold)}${WINDOW_SUFFIX[window]}`;
}

export function formatMeasuredValue(value: number, window: MonitorWindow): string {
  return `${formatNumericValue(value)}${WINDOW_SUFFIX[window]}`;
}

/**
 * Executes async work over `items` with a strict upper bound on in-flight tasks
 * so `Test All` does not overload Loza Collector.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.trunc(concurrency) || 1, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export async function evaluateMonitor(
  monitor: AlertMonitor,
  connection?: string,
): Promise<MonitorEvaluationResult> {
  const startedAt = performance.now();
  try {
    const { query: scopedQuery } = scopeMonitorQuery(monitor.query, monitor.window);
    const queryResult = await queryLqlEvents(scopedQuery, {}, 1000, connection);
    const { value, isBreaching } = evaluateMonitorResult(
      queryResult,
      monitor.operator,
      monitor.threshold,
    );
    const durationMs =
      typeof queryResult.duration_ms === "number"
        ? Math.round(queryResult.duration_ms)
        : Math.round(performance.now() - startedAt);

    return {
      status: isBreaching ? "breaching" : "ok",
      value,
      evaluatedAt: new Date().toISOString(),
      durationMs,
    };
  } catch (err: unknown) {
    return {
      status: "error",
      value: null,
      evaluatedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - startedAt),
      error: err instanceof Error ? err.message : "Query evaluation failed",
    };
  }
}
