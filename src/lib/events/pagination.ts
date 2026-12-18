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

/**
 * Merges rows from offset-based LQL pagination pages.
 *
 * Because collector LQL cursors are offset-based rather than snapshot-isolated,
 * newly ingested events arriving between page requests can shift offsets and
 * cause rows from earlier pages to reappear on later pages (while newer rows at
 * the head are missed). This helper:
 * 1. Deduplicates cross-page overlapping rows by `event_id` when present.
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
  const seenFromPreviousPages = new Set<string>();
  let duplicateRowCount = 0;

  for (const page of pages) {
    const pageEventIds = new Set<string>();
    for (const row of page.rows) {
      const eventId = extractEventId(row);
      if (eventId !== null) {
        if (seenFromPreviousPages.has(eventId)) {
          duplicateRowCount += 1;
          continue;
        }
        pageEventIds.add(eventId);
      }
      mergedRows.push(row);
    }
    for (const id of pageEventIds) {
      seenFromPreviousPages.add(id);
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
