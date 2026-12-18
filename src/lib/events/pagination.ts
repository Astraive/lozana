import type { QueryResult } from "@/types/event";

const EMPTY_ROWS: Record<string, unknown>[] = [];

export interface MergedPaginatedRowsResult {
  rows: Record<string, unknown>[];
  pageCount: number;
  duplicateRowCount: number;
  isOffsetPaginated: boolean;
  hasMore: boolean;
  isIncomplete: boolean;
}

function extractEventId(row: Record<string, unknown>): string | null {
  const raw = row.event_id;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(raw);
  }
  return null;
}

function canonicalizeValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  const valueType = typeof value;
  if (valueType === "string" || valueType === "boolean") {
    return JSON.stringify(value);
  }
  if (valueType === "number") {
    if (Number.isNaN(value)) return "number:NaN";
    if (!Number.isFinite(value)) return `number:${String(value)}`;
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (valueType === "object") {
    const obj = value as object;
    if (seen.has(obj)) return '"[Circular]"';
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        return `[${obj.map((item) => canonicalizeValue(item, seen)).join(",")}]`;
      }
      const record = obj as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const entries = keys.map(
        (key) => `${JSON.stringify(key)}:${canonicalizeValue(record[key], seen)}`,
      );
      return `{${entries.join(",")}}`;
    } finally {
      seen.delete(obj);
    }
  }
  return `${valueType}:${String(value)}`;
}

/**
 * Merges rows from offset-based LQL pagination pages.
 *
 * Because collector LQL cursors are offset-based rather than snapshot-isolated,
 * newly ingested events arriving between page requests can shift offsets and
 * cause rows from earlier pages to reappear on later pages (while newer rows at
 * the head are missed). This helper:
 * 1. Deduplicates cross-page overlapping rows only when `event_id` is present
 *    AND the full canonical row content matches a row from an earlier page, so
 *    arbitrary LQL queries that emit valid distinct result rows sharing an
 *    `event_id` (e.g. joins, expansions, or grouped projections) never lose rows.
 * 2. Counts skipped cross-page duplicates (`duplicateRowCount`).
 * 3. Keeps `isIncomplete` true whenever `hasMore` is true OR multiple offset
 *    pages were stitched together (`pages.length > 1`), so the UI never signals
 *    a guaranteed complete snapshot for an offset-paginated result.
 */
export function mergePaginatedQueryRows(
  pages: readonly QueryResult[] | undefined,
): MergedPaginatedRowsResult {
  if (!pages || pages.length === 0) {
    return {
      rows: EMPTY_ROWS,
      pageCount: 0,
      duplicateRowCount: 0,
      isOffsetPaginated: false,
      hasMore: false,
      isIncomplete: false,
    };
  }

  const latestPage = pages[pages.length - 1];
  const hasMore = Boolean(latestPage?.has_more || latestPage?.truncated);

  if (pages.length === 1) {
    return {
      rows: pages[0]?.rows ?? EMPTY_ROWS,
      pageCount: 1,
      duplicateRowCount: 0,
      isOffsetPaginated: false,
      hasMore,
      isIncomplete: hasMore,
    };
  }

  const mergedRows: Record<string, unknown>[] = [];
  const seenRowsFromPreviousPages = new Set<string>();
  let duplicateRowCount = 0;

  for (const page of pages) {
    const pageRowKeys = new Set<string>();
    for (const row of page.rows) {
      const eventId = extractEventId(row);
      if (eventId !== null) {
        const rowKey = canonicalizeValue(row);
        if (seenRowsFromPreviousPages.has(rowKey)) {
          duplicateRowCount += 1;
          continue;
        }
        pageRowKeys.add(rowKey);
      }
      mergedRows.push(row);
    }
    for (const rowKey of pageRowKeys) {
      seenRowsFromPreviousPages.add(rowKey);
    }
  }

  return {
    rows: mergedRows,
    pageCount: pages.length,
    duplicateRowCount,
    isOffsetPaginated: true,
    hasMore,
    isIncomplete: true,
  };
}
