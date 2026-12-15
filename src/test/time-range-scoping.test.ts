import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTimeRangeToLql,
  hasExplicitTimestampPredicate,
  isLqlDuration,
  requireLqlDuration,
} from "@/lib/lql/query-contract";
import {
  getTimeRangeBin,
  getTimeRangeLabel,
  isAnalyticalRoute,
  toRefetchInterval,
} from "@/lib/time-range";

const mockRequests = vi.hoisted(
  () => [] as Array<{ path: string; body: Record<string, unknown> }>,
);

vi.mock("@/lib/api/client", () => ({
  postJSON: async (path: string, body: Record<string, unknown>) => {
    mockRequests.push({ path, body });
    return { columns: [], rows: [] };
  },
  fetchJSON: vi.fn(),
}));

import {
  getErrorEvents,
  getEventsOverTime,
  getTopErrors,
  getTopServices,
} from "@/lib/api/events";

beforeEach(() => {
  mockRequests.length = 0;
});

describe("LQL duration validation and timestamp scoping", () => {
  it("validates LQL durations against the query contract pattern", () => {
    for (const valid of ["5m", "15m", "1h", "6h", "24h", "7d", "30d", "15s"]) {
      expect(isLqlDuration(valid)).toBe(true);
      expect(requireLqlDuration(valid)).toBe(valid);
    }
    for (const invalid of ["", "all", "1h) | take 1", "foo", "-5m", "1y"]) {
      expect(isLqlDuration(invalid)).toBe(false);
      expect(() => requireLqlDuration(invalid)).toThrow(/invalid LQL duration/i);
    }
  });

  it("injects where timestamp >= ago(<range>) when query has no explicit timestamp filter", () => {
    expect(
      applyTimeRangeToLql('from events | where level = "error" | take 100', {
        type: "relative",
        preset: "15m",
      }).query,
    ).toBe('from events | where timestamp >= ago(15m) | where level = "error" | take 100');

    expect(
      applyTimeRangeToLql("from events | sort timestamp desc | take 50", {
        type: "relative",
        preset: "6h",
      }).query,
    ).toBe("from events | where timestamp >= ago(6h) | sort timestamp desc | take 50");
  });

  it("leaves queries with explicit timestamp predicates untouched", () => {
    const withAgo = "from events | where timestamp >= ago(7d) | take 100";
    expect(hasExplicitTimestampPredicate(withAgo)).toBe(true);
    expect(applyTimeRangeToLql(withAgo, { type: "relative", preset: "15m" }).query).toBe(withAgo);

    const compound = 'from events | where service = "api" and timestamp >= ago(2h) | take 50';
    expect(hasExplicitTimestampPredicate(compound)).toBe(true);
    expect(applyTimeRangeToLql(compound, { type: "relative", preset: "15m" }).query).toBe(compound);
  });

  it("ignores timestamp mentioned only inside string literals or sort clauses", () => {
    const quoted = 'from events | where message contains "timestamp >= ago(7d)" | take 20';
    expect(hasExplicitTimestampPredicate(quoted)).toBe(false);
    expect(applyTimeRangeToLql(quoted, { type: "relative", preset: "1h" }).query).toBe(
      'from events | where timestamp >= ago(1h) | where message contains "timestamp >= ago(7d)" | take 20',
    );
  });

  it("rejects invalid timeRange values before interpolating into LQL", () => {
    expect(() =>
      applyTimeRangeToLql("from events | take 10", {
        type: "relative",
        preset: "1h) | take 1" as never,
      }),
    ).toThrow(/invalid LQL duration/i);
  });

  it("leaves non-LQL queries untouched", () => {
    expect(applyTimeRangeToLql("SELECT * FROM logs", { type: "relative", preset: "1h" }).query).toBe(
      "SELECT * FROM logs",
    );
  });
});

describe("events API timeRange scoping and bin selection", () => {
  it("scopes getEventsOverTime with appropriate bin sizes for each preset", async () => {
    const cases: Array<[string, string]> = [
      ["5m", "15s"],
      ["15m", "1m"],
      ["1h", "5m"],
      ["6h", "15m"],
      ["24h", "1h"],
      ["7d", "6h"],
      ["30d", "1d"],
    ];

    for (const [range, expectedBin] of cases) {
      mockRequests.length = 0;
      await getEventsOverTime(range);
      expect(mockRequests).toHaveLength(1);
      expect(mockRequests[0].body.query).toBe(
        `from events | where timestamp >= ago(${range}) | summarize event_count = count() by bin(timestamp, ${expectedBin}) | sort bin asc`,
      );
      expect(getTimeRangeBin(range)).toBe(expectedBin);
      expect(getTimeRangeLabel(range)).toBe(`Last ${range}`);
    }
  });

  it("scopes getTopServices, getTopErrors, and getErrorEvents when timeRange is supplied", async () => {
    await getTopServices(8, "15m");
    await getTopErrors(8, "6h");
    await getErrorEvents(100, "24h");

    expect(mockRequests[0].body.query).toBe(
      "from events | where timestamp >= ago(15m) | summarize event_count = count() by service | sort event_count desc | take 8",
    );
    expect(mockRequests[1].body.query).toBe(
      'from events | where timestamp >= ago(6h) | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take 8',
    );
    expect(mockRequests[2].body.query).toBe(
      'from events | where timestamp >= ago(24h) | where level = "error" or level = "fatal" | sort timestamp desc',
    );
    expect(mockRequests[2].body.page_size).toBe(100);
  });
});

describe("refetch interval and analytical route helpers", () => {
  it("converts autoRefreshInterval seconds to ms or false, respecting overrides", () => {
    expect(toRefetchInterval(0)).toBe(false);
    expect(toRefetchInterval(5)).toBe(5_000);
    expect(toRefetchInterval(15)).toBe(15_000);
    expect(toRefetchInterval(30)).toBe(30_000);
    expect(toRefetchInterval(60)).toBe(60_000);
    expect(toRefetchInterval(15, false)).toBe(false);
    expect(toRefetchInterval(0, 5_000)).toBe(5_000);
  });

  it("identifies analytical vs non-analytical routes", () => {
    for (const route of ["/", "/errors", "/explore", "/traces", "/dashboards"]) {
      expect(isAnalyticalRoute(route)).toBe(true);
    }
    for (const route of ["/settings", "/alerts", "/collector", "/services", "/incidents"]) {
      expect(isAnalyticalRoute(route)).toBe(false);
    }
  });
});
