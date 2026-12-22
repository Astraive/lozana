import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  shouldSyncUrlQuery,
  shouldOpenNewTabForQuery,
  resolveQueryError,
  errorMessage,
  isSinkHealthy,
  sinkStatus,
  formatHealthMetric,
  isLatestRequest,
} from "@/lib/page-logic";
import { ApiError } from "@/lib/api/errors";
import { LqlQueryError } from "@/lib/api/events";
import { shouldRetryQuery } from "@/lib/query-client";
import { testCollectorConnection, testCortexConnection } from "@/lib/api/client";
import { useAppStore } from "@/stores/app.store";

describe("Explore URL -> tab sync (LOZ-BUG-003)", () => {
  it("syncs when a URL query is first present", () => {
    expect(shouldSyncUrlQuery("from events", null)).toBe(true);
  });

  it("syncs when the URL query changes via explicit navigation", () => {
    expect(shouldSyncUrlQuery("from events | take 5", "from events")).toBe(true);
  });

  it("does not sync when only the active tab changed (URL unchanged)", () => {
    // Regression: arriving with ?q=X then switching to a tab with query Y must
    // not overwrite Y with X.
    expect(shouldSyncUrlQuery("from events", "from events")).toBe(false);
  });

  it("does not sync an empty or whitespace-only URL query", () => {
    expect(shouldSyncUrlQuery("", null)).toBe(false);
    expect(shouldSyncUrlQuery("   ", "from events")).toBe(false);
  });
});

describe("shouldOpenNewTabForQuery", () => {
  const DEFAULT_QUERY = "from events | limit 100";

  it("opens a new tab when the active tab is pinned or modified", () => {
    expect(
      shouldOpenNewTabForQuery(
        { query: DEFAULT_QUERY, isPinned: true },
        'from events | where level = "error"',
      ),
    ).toBe(true);
    expect(
      shouldOpenNewTabForQuery(
        { query: 'from events | where service = "checkout"', isPinned: false },
        'from events | where level = "error"',
      ),
    ).toBe(true);
  });

  it("reuses the active tab when it is unpinned at the default query or already matches", () => {
    expect(
      shouldOpenNewTabForQuery(
        { query: DEFAULT_QUERY, isPinned: false },
        'from events | where level = "error"',
      ),
    ).toBe(false);
    expect(
      shouldOpenNewTabForQuery(
        { query: 'from events | where level = "error"', isPinned: true },
        'from events | where level = "error"',
      ),
    ).toBe(false);
  });
});

describe("Query failures are user-visible (LOZ-BUG-003)", () => {
  it("surfaces LQL diagnostics with the LQL title and preserves structured diagnostics", () => {
    const diagnostics = [
      {
        code: "LQL102",
        severity: "error",
        message: "unknown column",
        primary_span: { start: 20, end: 26 },
        labels: [{ span: { start: 20, end: 26 }, message: "did you mean service?" }],
      },
    ];
    const error = new LqlQueryError("bad query", 400, diagnostics);
    expect(resolveQueryError(error)).toEqual({
      title: "LQL Diagnostic Errors",
      messages: ["unknown column"],
      diagnostics,
    });
  });

  it("falls back to the LQL message when no diagnostics are present", () => {
    expect(resolveQueryError(new LqlQueryError("compile failed", 400))).toEqual({
      title: "LQL Diagnostic Errors",
      messages: ["compile failed"],
      diagnostics: [],
    });
  });

  it("shows a generic error for network/abort failures instead of an empty result", () => {
    expect(resolveQueryError(new Error("Failed to fetch"))).toEqual({
      title: "Query failed",
      messages: ["Failed to fetch"],
    });
    expect(resolveQueryError("offline")).toEqual({
      title: "Query failed",
      messages: ["offline"],
    });
  });

  it("always returns a visible message for unknown failures and none for no error", () => {
    expect(resolveQueryError({})?.messages[0]).toBeTruthy();
    expect(resolveQueryError(null)).toBeNull();
  });

  it("suppresses error banners for AbortError cancellations", () => {
    expect(resolveQueryError(new DOMException("The operation was aborted.", "AbortError"))).toBeNull();
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    expect(resolveQueryError(abortErr)).toBeNull();
  });

  it("disables automatic retries for permanent 4xx LqlQueryError, permanent non-JSON 4xx ApiError, and AbortError while retrying transient 408, rate-limit 429, 5xx, and network errors", () => {
    // Permanent 4xx structured LQL errors: 0 retries
    expect(shouldRetryQuery(0, new LqlQueryError("bad syntax", 400))).toBe(false);
    expect(shouldRetryQuery(0, new LqlQueryError("unauthorized", 401))).toBe(false);
    expect(shouldRetryQuery(0, new LqlQueryError("forbidden", 403))).toBe(false);
    expect(shouldRetryQuery(0, new LqlQueryError("not found", 404))).toBe(false);
    expect(shouldRetryQuery(0, new LqlQueryError("unprocessable", 422))).toBe(false);

    // Permanent 4xx non-JSON HTTP ApiErrors (e.g. plain-text or HTML proxy responses): 0 retries
    expect(shouldRetryQuery(0, new ApiError("HTTP 400: Bad Request", 400, "Bad Request"))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 401: Unauthorized", 401, "Unauthorized"))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 403: Forbidden", 403, "<html>403 Forbidden</html>"))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 404: Not Found", 404, "Not Found"))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 422: Unprocessable Entity", 422, "Unprocessable Entity"))).toBe(false);

    // User-initiated cancellations: 0 retries
    expect(shouldRetryQuery(0, new DOMException("Aborted", "AbortError"))).toBe(false);

    // Transient 408 Request Timeout (structured & non-JSON): retry up to 2 times (3 total attempts)
    expect(shouldRetryQuery(0, new LqlQueryError("request timeout", 408))).toBe(true);
    expect(shouldRetryQuery(1, new LqlQueryError("request timeout", 408))).toBe(true);
    expect(shouldRetryQuery(2, new LqlQueryError("request timeout", 408))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 408: Request Timeout", 408, "Request Timeout"))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError("HTTP 408: Request Timeout", 408, "Request Timeout"))).toBe(true);
    expect(shouldRetryQuery(2, new ApiError("HTTP 408: Request Timeout", 408, "Request Timeout"))).toBe(false);

    // Rate-limit 429 Too Many Requests (structured & non-JSON): retry up to 2 times (3 total attempts)
    expect(shouldRetryQuery(0, new LqlQueryError("rate limit exceeded", 429))).toBe(true);
    expect(shouldRetryQuery(1, new LqlQueryError("rate limit exceeded", 429))).toBe(true);
    expect(shouldRetryQuery(2, new LqlQueryError("rate limit exceeded", 429))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("HTTP 429: Too Many Requests", 429, "Too Many Requests"))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError("HTTP 429: Too Many Requests", 429, "Too Many Requests"))).toBe(true);
    expect(shouldRetryQuery(2, new ApiError("HTTP 429: Too Many Requests", 429, "Too Many Requests"))).toBe(false);

    // 5xx and network errors: retry up to 2 times
    expect(shouldRetryQuery(0, new LqlQueryError("server error", 500))).toBe(true);
    expect(shouldRetryQuery(0, new ApiError("HTTP 502: Bad Gateway", 502, "<html>502 Bad Gateway</html>"))).toBe(true);
    expect(shouldRetryQuery(1, new Error("network failure"))).toBe(true);
    expect(shouldRetryQuery(2, new Error("network failure"))).toBe(false);
  });

  it("formats unknown async error messages for page banners", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("oops")).toBe("oops");
    expect(errorMessage(null, "fallback")).toBe("fallback");
  });
});

describe("Health consistency (LOZ-BUG-003)", () => {
  it("treats ok/healthy with zero errors as healthy", () => {
    expect(isSinkHealthy({ status: "ok", errors: 0 })).toBe(true);
    expect(isSinkHealthy({ status: "OK", errors: 0 })).toBe(true);
    expect(isSinkHealthy({ status: "healthy", errors: 0 })).toBe(true);
  });

  it("normalizes sink status consistently for display and health styling", () => {
    expect(sinkStatus({ status: " OFFLINE ", errors: 0 })).toBe("offline");
    expect(isSinkHealthy({ status: " OFFLINE ", errors: 0 })).toBe(false);
    expect(sinkStatus({ status: "ok", errors: 0 })).toBe("healthy");
    expect(sinkStatus({ status: "ok", errors: 2 })).toBe("degraded");
  });

  it("treats any error count or degraded status as unhealthy", () => {
    expect(isSinkHealthy({ status: "ok", errors: 2 })).toBe(false);
    expect(isSinkHealthy({ status: "degraded", errors: 0 })).toBe(false);
    expect(isSinkHealthy({})).toBe(false);
  });

  it("renders zero as a value and only missing data as a dash", () => {
    expect(formatHealthMetric(0)).toBe("0");
    expect(formatHealthMetric(1234)).toBe("1,234");
    expect(formatHealthMetric(null)).toBe("\u2014");
    expect(formatHealthMetric(undefined)).toBe("\u2014");
  });
});

describe("Stale async guard (LOZ-BUG-003)", () => {
  it("accepts only the latest request id", () => {
    expect(isLatestRequest(2, 2)).toBe(true);
    expect(isLatestRequest(1, 2)).toBe(false);
  });
});

describe("Settings connection test uses draft values (LOZ-BUG-003)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAppStore.setState({
      collectorUrl: "http://127.0.0.1:9308",
      cortexUrl: "http://saved-cortex:9312",
    });
  });

  it("tests the draft collector URL rather than the saved one", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);
    await testCollectorConnection("http://draft-collector:9308/");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://draft-collector:9308/status");
  });

  it("tests the draft cortex URL rather than the saved one", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);
    await testCortexConnection("  http://draft-cortex:9312  ");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://draft-cortex:9312/healthz");
  });

  it("falls back to the saved URL when no draft is provided", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);
    await testCollectorConnection();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://127.0.0.1:9308/status");
  });

  it("uses draft credentials and tenancy overrides without falling back on explicit empty key", async () => {
    useAppStore.setState({
      apiKey: "saved_key",
      activeCollector: "saved-collector",
      activeEnvironment: "staging",
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    await testCollectorConnection("http://127.0.0.1:9309/", {
      apiKey: "draft_key",
      activeCollector: "edge-1",
      activeEnvironment: "production",
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://127.0.0.1:9309/collectors/edge-1/status");
    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.get("Authorization")).toBe("Bearer draft_key");
    expect(firstHeaders.has("X-Loza-Collector")).toBe(false);
    expect(firstHeaders.get("X-Loza-Env")).toBe("production");

    await testCollectorConnection("http://127.0.0.1:9309/", {
      apiKey: "",
      activeCollector: "",
      activeEnvironment: "all",
    });
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("http://127.0.0.1:9309/status");
    const secondHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(secondHeaders.has("Authorization")).toBe(false);
    expect(secondHeaders.has("X-Loza-Collector")).toBe(false);
    expect(secondHeaders.has("X-Loza-Env")).toBe(false);
  });
});
