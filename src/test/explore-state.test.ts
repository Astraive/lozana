import { describe, expect, it } from "vitest";
import {
  canExportRows,
  computeColumnSchemaSignature,
  computeExploreResultScopeKey,
  getExploreResultStatus,
  getExploreRowKey,
  isAggregateColumnSchema,
  isEventInDiff,
  resolveSortColumn,
  resolveVisibleColumnsForSchema,
  scopeDiffSelectionToRows,
  scopeSelectedEventToRows,
  toggleDiffSelection,
} from "@/lib/explore-state";

describe("explore-state pure controller helpers", () => {
  it("normalizes result status across idle, loading, error, and ready states", () => {
    expect(
      getExploreResultStatus({
        enabled: false,
        isLoading: false,
        isFetching: false,
        isError: false,
        hasData: false,
      }),
    ).toBe("idle");

    expect(
      getExploreResultStatus({
        enabled: true,
        isLoading: true,
        isFetching: true,
        isError: false,
        hasData: false,
      }),
    ).toBe("loading");

    expect(
      getExploreResultStatus({
        enabled: true,
        isLoading: false,
        isFetching: false,
        isError: true,
        hasData: false,
      }),
    ).toBe("error");

    expect(
      getExploreResultStatus({
        enabled: true,
        isLoading: false,
        isFetching: false,
        isError: false,
        hasData: true,
      }),
    ).toBe("ready");
  });

  it("derives stable row keys for rows with and without event_id regardless of key order", () => {
    expect(getExploreRowKey({ event_id: "evt-1", service: "api" })).toBe("id:evt-1");

    const rowA = { service: "checkout-api", event_count: 1420, p95_duration_ms: 248 };
    const rowAShuffled = { p95_duration_ms: 248, service: "checkout-api", event_count: 1420 };
    const rowB = { service: "auth-service", event_count: 980, p95_duration_ms: 112 };

    expect(getExploreRowKey(rowA)).toBe(getExploreRowKey(rowAShuffled));
    expect(getExploreRowKey(rowA)).not.toBe(getExploreRowKey(rowB));
  });

  it("toggles diff selection cleanly for rows without event_id and reports add/remove/replace", () => {
    const rowA = { service: "checkout-api", event_count: 1420 };
    const rowB = { service: "auth-service", event_count: 980 };
    const rowC = { service: "billing-sync", event_count: 290 };

    const first = toggleDiffSelection([], rowA);
    expect(first.action).toBe("added");
    expect(first.nextEvents).toHaveLength(1);
    expect(isEventInDiff(first.nextEvents, rowA)).toBe(true);

    const second = toggleDiffSelection(first.nextEvents, rowB);
    expect(second.action).toBe("added");
    expect(second.nextEvents).toHaveLength(2);

    const third = toggleDiffSelection(second.nextEvents, rowC);
    expect(third.action).toBe("replaced");
    expect(third.nextEvents).toEqual([rowB, rowC]);

    const removed = toggleDiffSelection(third.nextEvents, rowC);
    expect(removed.action).toBe("removed");
    expect(removed.nextEvents).toEqual([rowB]);
    expect(isEventInDiff(removed.nextEvents, rowC)).toBe(false);
  });

  it("computes schema signatures, resolves visible columns, and resets invalid sort columns", () => {
    const rawCols = ["timestamp", "service", "level", "event", "duration_ms"];
    const aggCols = ["service", "event_count", "p95_duration_ms"];

    expect(computeColumnSchemaSignature(rawCols)).not.toBe(
      computeColumnSchemaSignature(aggCols),
    );
    expect(resolveVisibleColumnsForSchema(aggCols, ["timestamp", "service"])).toEqual(aggCols);
    expect(resolveVisibleColumnsForSchema([], ["timestamp", "service"])).toEqual([
      "timestamp",
      "service",
    ]);

    expect(resolveSortColumn("timestamp", aggCols)).toBe("service");
    expect(resolveSortColumn("p95_duration_ms", aggCols)).toBe("p95_duration_ms");
    expect(resolveSortColumn("nonexistent", rawCols)).toBe("timestamp");

    expect(isAggregateColumnSchema(aggCols)).toBe(true);
    expect(isAggregateColumnSchema(rawCols)).toBe(false);
  });

  it("disables export when rows are empty or query is errored", () => {
    expect(canExportRows([], false)).toBe(false);
    expect(canExportRows([{ service: "api" }], true)).toBe(false);
    expect(canExportRows([{ service: "api" }], false)).toBe(true);
  });

  it("changes result scope key across query, connection, and revision changes and scopes diff rows to active rows", () => {
    const baseKey = computeExploreResultScopeKey({
      query: "from events | limit 100",
      connection: "",
      queryScopeRevision: 1,
      executionRevision: 1,
      queryEnabled: true,
    });

    expect(
      computeExploreResultScopeKey({
        query: "from events | where level = \"error\" | limit 100",
        connection: "",
        queryScopeRevision: 1,
        executionRevision: 1,
        queryEnabled: true,
      }),
    ).not.toBe(baseKey);

    expect(
      computeExploreResultScopeKey({
        query: "from events | limit 100",
        connection: "analytics-ch",
        queryScopeRevision: 1,
        executionRevision: 1,
        queryEnabled: true,
      }),
    ).not.toBe(baseKey);

    expect(
      computeExploreResultScopeKey({
        query: "from events | limit 100",
        connection: "",
        queryScopeRevision: 2,
        executionRevision: 1,
        queryEnabled: true,
      }),
    ).not.toBe(baseKey);

    expect(
      computeExploreResultScopeKey({
        query: "from events | limit 100",
        connection: "",
        timeRange: { type: "relative", preset: "24h" },
        queryScopeRevision: 1,
        executionRevision: 1,
        queryEnabled: true,
      }),
    ).not.toBe(
      computeExploreResultScopeKey({
        query: "from events | limit 100",
        connection: "",
        timeRange: { type: "relative", preset: "1h" },
        queryScopeRevision: 1,
        executionRevision: 1,
        queryEnabled: true,
      }),
    );

    const rowA = { event_id: "evt-1", service: "checkout-api" };
    const rowB = { event_id: "evt-2", service: "auth-service" };
    const rowBFresh = { event_id: "evt-2", service: "auth-service-v2" };
    const rowC = { event_id: "evt-3", service: "billing-sync" };

    expect(scopeDiffSelectionToRows([rowA, rowB], [rowBFresh, rowC])).toEqual([rowBFresh]);
    expect(scopeDiffSelectionToRows([rowA, rowB], [])).toEqual([]);

    expect(scopeSelectedEventToRows(rowB, [rowBFresh, rowC])).toBe(rowBFresh);
    expect(scopeSelectedEventToRows(rowA, [rowBFresh, rowC])).toBeNull();
    expect(scopeSelectedEventToRows(null, [rowBFresh, rowC])).toBeNull();
    expect(scopeSelectedEventToRows(rowB, [])).toBeNull();
  });
});
