import type { QueryResult } from "@/types/event";

const EMPTY_ROWS: Record<string, unknown>[] = [];

export interface MergedPaginatedRowsResult {
  rows: Record<string, unknown>[];
  pageCount: number;
  isOffsetPaginated: boolean;
  hasMore: boolean;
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
 * 2. `isIncomplete` stays true whenever `hasMore` is true OR multiple offset
 *    pages were stitched together (`pages.length > 1`), so the UI keeps the
 *    incomplete-result warning visible instead of signaling a guaranteed
 *    complete snapshot.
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
      isIncomplete: false,
    };
  }

  const latestPage = pages[pages.length - 1];
  const hasMore = Boolean(latestPage?.has_more || latestPage?.truncated);

  if (pages.length === 1) {
    return {
      rows: pages[0]?.rows ?? EMPTY_ROWS,
      pageCount: 1,
      isOffsetPaginated: false,
      hasMore,
      isIncomplete: hasMore,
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
    isIncomplete: true,
  };
}
