import { LqlQueryError, isAbortError, type LqlDiagnostic } from "@/lib/api/errors";

/**
 * Pure, DOM-free helpers shared by the page components.
 *
 * These live in their own module so the page behaviors called out by
 * LOZ-BUG-003 can be regression-tested without mounting React components.
 */

/** Resolve a query failure into something a page can show in an error banner. */
export interface QueryErrorDisplay {
  title: string;
  messages: string[];
  diagnostics?: LqlDiagnostic[];
}

/**
 * Only sync a URL-supplied query into the active tab when the URL genuinely
 * changed (initial load or explicit navigation). A tab switch changes the
 * active query but not the URL, so it must never trigger this sync.
 */
export function shouldSyncUrlQuery(
  urlQuery: string,
  lastSyncedUrlQuery: string | null
): boolean {
  return urlQuery.trim().length > 0 && urlQuery !== lastSyncedUrlQuery;
}

const DEFAULT_EXPLORE_QUERY = "from events | limit 100";

/**
 * Determine whether opening an incoming query (from `/queries` or a `?q=` URL)
 * should open a new Explore tab instead of overwriting the active tab.
 *
 * Returns `true` when the active tab is pinned or contains user edits that
 * differ from both the default query and the incoming query.
 */
export function shouldOpenNewTabForQuery(
  activeTab: { query: string; isPinned?: boolean } | undefined,
  incomingQuery: string,
  defaultQuery = DEFAULT_EXPLORE_QUERY,
): boolean {
  if (!activeTab) return false;
  const trimmedIncoming = incomingQuery.trim();
  const trimmedActive = activeTab.query.trim();
  if (!trimmedIncoming || trimmedActive === trimmedIncoming) return false;
  if (activeTab.isPinned) return true;
  return trimmedActive.length > 0 && trimmedActive !== defaultQuery.trim();
}

/**
 * Turn any query failure into a user-visible banner. LQL failures surface
 * their diagnostics; network/abort/unknown failures get a generic message so a
 * failed query never looks like an empty result.
 */
export function resolveQueryError(error: unknown): QueryErrorDisplay | null {
  if (error == null) return null;
  if (isAbortError(error)) return null;

  if (error instanceof LqlQueryError) {
    const diagnostics = error.diagnostics ?? [];
    return {
      title: "LQL Diagnostic Errors",
      messages: diagnostics.length
        ? diagnostics.map((d) => d.message)
        : [error.message || "LQL compilation failed"],
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
  }

  if (error instanceof Error && error.message) {
    return { title: "Query failed", messages: [error.message] };
  }

  if (typeof error === "string" && error) {
    return { title: "Query failed", messages: [error] };
  }

  return {
    title: "Query failed",
    messages: ["The query could not be executed. Check the connection and retry."],
  };
}

/** Best-effort human-readable message for an unknown async error. */
export function errorMessage(error: unknown, fallback = "Unknown error"): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

/**
 * Return the normalized status shown for a sink. Error counts degrade an
 * otherwise healthy status, while reported non-healthy statuses remain intact.
 */
export function sinkStatus(sink: { status?: string; errors?: number }): string {
  const status = (sink.status ?? "").trim().toLowerCase();
  if (status === "ok" || status === "healthy") {
    return (sink.errors ?? 0) > 0 ? "degraded" : "healthy";
  }
  return status || "unknown";
}

/** Overview and Collector share one normalized sink-health definition. */
export function isSinkHealthy(sink: { status?: string; errors?: number }): boolean {
  return sinkStatus(sink) === "healthy";
}

/**
 * Format a health metric for display: zero is a real value, only missing data
 * is shown as a dash.
 */
export function formatHealthMetric(
  value: number | null | undefined,
  fallback = "\u2014"
): string {
  return value == null ? fallback : value.toLocaleString();
}

/** Guard against stale async responses completing out of order. */
export function isLatestRequest(requestId: number, currentRequestId: number): boolean {
  return requestId === currentRequestId;
}
