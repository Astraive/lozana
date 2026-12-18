import type { LozaEvent } from "@/types/event";

export type ExploreRow = LozaEvent | Record<string, unknown>;

export type ExploreResultStatus = "idle" | "loading" | "error" | "ready";

export type DiffToggleAction = "added" | "removed" | "replaced";

export interface DiffToggleResult {
  nextEvents: ExploreRow[];
  action: DiffToggleAction;
  key: string;
}

export interface ExploreResultStatusInput {
  enabled: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  hasData: boolean;
}

/**
 * Normalize React Query flags into a single Explore result status so toolbar,
 * data grid, and facet sidebar never disagree on loading vs error vs empty.
 */
export function getExploreResultStatus({
  enabled,
  isLoading,
  isFetching,
  isError,
  hasData,
}: ExploreResultStatusInput): ExploreResultStatus {
  if (!enabled) return "idle";
  if (isLoading || (isFetching && !hasData && !isError)) return "loading";
  if (isError) return "error";
  if (hasData) return "ready";
  return "idle";
}

function stableSerialize(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean") {
    return JSON.stringify(value);
  }
  if (type !== "object") {
    return JSON.stringify(String(value));
  }
  const obj = value as object;
  if (seen.has(obj)) return '"[Circular]"';
  seen.add(obj);

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item, seen)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key], seen)}`)
    .join(",")}}`;
}

/**
 * Deterministic row identity shared across ExplorePage, EventDataGrid, and
 * EventDetailDrawer. Prefers a non-empty `event_id` and falls back to a stable
 * canonical serialization of the row so rows without `event_id` (such as
 * aggregate `summarize` results) toggle consistently regardless of sort order.
 */
export function getExploreRowKey(event: ExploreRow): string {
  const rawId = (event as Record<string, unknown>).event_id;
  if (rawId !== undefined && rawId !== null) {
    const strId = String(rawId).trim();
    if (strId.length > 0) {
      return `id:${strId}`;
    }
  }
  return `row:${stableSerialize(event, new WeakSet<object>())}`;
}

export function isEventInDiff(selected: readonly ExploreRow[], event: ExploreRow): boolean {
  const targetKey = getExploreRowKey(event);
  return selected.some((item) => getExploreRowKey(item) === targetKey);
}

/**
 * Toggle a row in the 2-slot comparison diff selection using shared row keys.
 */
export function toggleDiffSelection(
  current: readonly ExploreRow[],
  event: ExploreRow,
): DiffToggleResult {
  const key = getExploreRowKey(event);
  const exists = current.some((item) => getExploreRowKey(item) === key);
  if (exists) {
    return {
      nextEvents: current.filter((item) => getExploreRowKey(item) !== key),
      action: "removed",
      key,
    };
  }
  if (current.length >= 2) {
    return {
      nextEvents: [current[1], event],
      action: "replaced",
      key,
    };
  }
  return {
    nextEvents: [...current, event],
    action: "added",
    key,
  };
}

export interface ExploreResultScopeInput {
  query: string;
  parameters?: Record<string, unknown>;
  connection?: string;
  timeRange?: unknown;
  queryScopeRevision?: number;
  executionRevision?: number;
  queryEnabled?: boolean;
}

/**
 * Compute a deterministic scope key representing the active Explore query
 * execution and connection context so transient UI selections (such as diff
 * rows) never leak across query or connection changes.
 */
export function computeExploreResultScopeKey({
  query,
  parameters = {},
  connection = "",
  timeRange,
  queryScopeRevision = 0,
  executionRevision = 0,
  queryEnabled = true,
}: ExploreResultScopeInput): string {
  return stableSerialize(
    {
      query: query.trim(),
      parameters,
      connection,
      timeRange: timeRange ?? null,
      queryScopeRevision,
      executionRevision,
      queryEnabled,
    },
    new WeakSet<object>(),
  );
}

/**
 * Scope diff selections to rows that still exist in the active result set,
 * returning the current active row instances rather than stale snapshots.
 */
export function scopeDiffSelectionToRows(
  selected: readonly ExploreRow[],
  activeRows: readonly ExploreRow[],
): ExploreRow[] {
  if (selected.length === 0 || activeRows.length === 0) {
    return [];
  }
  const activeRowsByKey = new Map<string, ExploreRow>();
  for (const row of activeRows) {
    const key = getExploreRowKey(row);
    if (!activeRowsByKey.has(key)) {
      activeRowsByKey.set(key, row);
    }
  }
  const scoped: ExploreRow[] = [];
  for (const row of selected) {
    const currentRow = activeRowsByKey.get(getExploreRowKey(row));
    if (currentRow) {
      scoped.push(currentRow);
    }
  }
  return scoped;
}

/**
 * Scope a selected event row to the active result set, returning the current
 * active row instance rather than a stale snapshot.
 */
export function scopeSelectedEventToRows(
  selected: ExploreRow | null,
  activeRows: readonly ExploreRow[],
): ExploreRow | null {
  if (!selected || activeRows.length === 0) {
    return null;
  }
  const targetKey = getExploreRowKey(selected);
  for (const row of activeRows) {
    if (row === selected || getExploreRowKey(row) === targetKey) {
      return row;
    }
  }
  return null;
}

/**
 * Compute an order-sensitive schema signature from the result columns.
 */
export function computeColumnSchemaSignature(columns: readonly string[]): string {
  return columns.join("\u001f");
}

/**
 * Resolve the initial visible columns for a result schema.
 */
export function resolveVisibleColumnsForSchema(
  columns: readonly string[],
  defaultVisibleColumns: readonly string[],
  maxInitialColumns = 8,
): string[] {
  if (columns.length > 0) {
    return columns.slice(0, maxInitialColumns);
  }
  return [...defaultVisibleColumns];
}

/**
 * Keep the current sort column if it still exists in the available columns;
 * otherwise fall back to `timestamp` (if present) or the first available column.
 */
export function resolveSortColumn(
  currentSortColumn: string,
  availableColumns: readonly string[],
): string {
  if (availableColumns.length === 0) return "";
  if (currentSortColumn && availableColumns.includes(currentSortColumn)) {
    return currentSortColumn;
  }
  if (availableColumns.includes("timestamp")) {
    return "timestamp";
  }
  return availableColumns[0];
}

const RAW_EVENT_MARKER_COLUMNS = new Set(["event_id", "trace_id", "span_id", "timestamp"]);

/**
 * Heuristic to identify aggregate query schemas (e.g. `summarize ... by ...`)
 * which do not carry raw event identifiers or timestamps.
 */
export function isAggregateColumnSchema(columns: readonly string[]): boolean {
  if (columns.length === 0) return false;
  return !columns.some((col) => RAW_EVENT_MARKER_COLUMNS.has(col));
}

/**
 * Export controls are only enabled when there is at least one row and the
 * query is not in an error state.
 */
export function canExportRows(rows: readonly unknown[], isError: boolean): boolean {
  return !isError && rows.length > 0;
}
