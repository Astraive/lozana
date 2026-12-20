import type { QueryResult, QueryResultCompleteness } from "@/types/event";

const EMPTY_ROWS: Record<string, unknown>[] = [];

export function getQueryResultCompleteness(
  result: QueryResult | undefined,
): QueryResultCompleteness {
  if (!result) return "unknown";
  if (
    result.completeness === "complete" ||
    result.completeness === "truncated" ||
    result.completeness === "unknown"
  ) {
    return result.completeness;
  }
  const hasMoreDefined = typeof result.has_more === "boolean";
  const truncatedDefined = typeof result.truncated === "boolean";
  if (!hasMoreDefined && !truncatedDefined) {
    return "unknown";
  }
  return result.has_more === true || result.truncated === true ? "truncated" : "complete";
}

export interface MergedPaginatedRowsResult {
  rows: Record<string, unknown>[];
  pageCount: number;
  isOffsetPaginated: boolean;
  hasMore: boolean;
  completeness: QueryResultCompleteness;
  isCompletenessUnknown: boolean;
  isIncomplete: boolean;
}

/**
 * Merges rows from offset-based LQL pagination pages.
 *
 * Because collector LQL cursors are offset-based rather than snapshot-isolated
 * and `POST /lql/query` provides no result-level row identity guarantee:
 * 1. All returned rows are preserved in page order so arbitrary projections,
 *    joins, or expansions that legitimately emit identical rows across page
 *    boundaries never lose data.
 * 2. `isIncomplete` stays true whenever `hasMore` is true, completeness is
 *    unknown on non-empty legacy responses (absent truncation metadata), OR
 *    multiple offset pages were stitched together (`pages.length > 1`), so the
 *    UI never signals a guaranteed complete snapshot.
 */
export function mergePaginatedQueryRows(
  pages: readonly QueryResult[] | undefined,
): MergedPaginatedRowsResult {
  if (!pages || pages.length === 0) {
    return {
      rows: EMPTY_ROWS,
      pageCount: 0,
      isOffsetPaginated: false,
      hasMore: false,
      completeness: "unknown",
      isCompletenessUnknown: false,
      isIncomplete: false,
    };
  }

  const latestPage = pages[pages.length - 1];
  const completeness = getQueryResultCompleteness(latestPage);
  const hasMore = completeness === "truncated";

  if (pages.length === 1) {
    const rows = pages[0]?.rows ?? EMPTY_ROWS;
    const isCompletenessUnknown = completeness === "unknown" && rows.length > 0;
    return {
      rows,
      pageCount: 1,
      isOffsetPaginated: false,
      hasMore,
      completeness,
      isCompletenessUnknown,
      isIncomplete: hasMore || isCompletenessUnknown,
    };
  }

  const mergedRows: Record<string, unknown>[] = [];
  for (const page of pages) {
    for (const row of page.rows) {
      mergedRows.push(row);
    }
  }

  return {
    rows: mergedRows,
    pageCount: pages.length,
    isOffsetPaginated: true,
    hasMore,
    completeness,
    isCompletenessUnknown: completeness === "unknown" && mergedRows.length > 0,
    isIncomplete: true,
  };
}
