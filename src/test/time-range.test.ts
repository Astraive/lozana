import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIME_RANGE,
  formatTimeRangeLabel,
  formatUtcInput,
  isValidAbsoluteRange,
  normalizeTimeRange,
  parseTimeRangeFromSearchParams,
  parseUtcInput,
  resolveAutoRefreshInterval,
  writeTimeRangeToSearchParams,
} from "@/lib/time-range";
import {
  applyTimeRangeToLql,
  hasExplicitTimestampPredicate,
} from "@/lib/lql/query-contract";
import { migratePersistedAppState, useAppStore } from "@/stores/app.store";

describe("time range utilities and persistence migration", () => {
  it("migrates legacy string timeRange values cleanly in migratePersistedAppState", () => {
    const migrated = migratePersistedAppState({
      timeRange: "15m",
      autoRefreshInterval: 30,
    });
    expect(migrated.timeRange).toEqual({ type: "relative", preset: "15m" });
    expect(migrated.autoRefreshInterval).toBe(30);

    const fallback = migratePersistedAppState({
      timeRange: "invalid-window",
      autoRefreshInterval: -5,
    });
    expect(fallback.timeRange).toEqual(DEFAULT_TIME_RANGE);
    expect(fallback.autoRefreshInterval).toBe(0);
  });

  it("preserves valid persisted absolute ranges and rejects inverted ones", () => {
    const valid = migratePersistedAppState({
      timeRange: {
        type: "absolute",
        from: "2026-12-11T14:00:00.000Z",
        to: "2026-12-11T15:30:00.000Z",
      },
    });
    expect(valid.timeRange).toEqual({
      type: "absolute",
      from: "2026-12-11T14:00:00.000Z",
      to: "2026-12-11T15:30:00.000Z",
    });

    const inverted = migratePersistedAppState({
      timeRange: {
        type: "absolute",
        from: "2026-12-11T16:00:00.000Z",
        to: "2026-12-11T15:00:00.000Z",
      },
    });
    expect(inverted.timeRange).toEqual(DEFAULT_TIME_RANGE);
  });

  it("parses and formats UTC inputs and rejects malformed or rollover dates", () => {
    expect(parseUtcInput("2026-12-11 14:35:00 UTC")).toBe("2026-12-11T14:35:00.000Z");
    expect(parseUtcInput("2026-12-11 14:35")).toBe("2026-12-11T14:35:00.000Z");
    expect(parseUtcInput("2026-12-11T14:35:00Z")).toBe("2026-12-11T14:35:00.000Z");
    expect(parseUtcInput("2026-02-31 12:00:00 UTC")).toBeNull();
    expect(parseUtcInput("not-a-date")).toBeNull();

    expect(formatUtcInput("2026-12-11T14:35:00.000Z")).toBe("2026-12-11 14:35:00 UTC");
    expect(
      isValidAbsoluteRange("2026-12-11T14:00:00Z", "2026-12-11T15:30:00Z"),
    ).toBe(true);
    expect(
      isValidAbsoluteRange("2026-12-11T15:30:00Z", "2026-12-11T15:30:00Z"),
    ).toBe(false);
    expect(
      isValidAbsoluteRange("2026-12-11T16:00:00Z", "2026-12-11T15:30:00Z"),
    ).toBe(false);
  });

  it("round-trips relative and absolute ranges through URLSearchParams while preserving other params", () => {
    const base = new URLSearchParams("q=from%20events%20%7C%20limit%20100");
    const relParams = writeTimeRangeToSearchParams(base, {
      type: "relative",
      preset: "15m",
    });
    expect(relParams.get("q")).toBe("from events | limit 100");
    expect(relParams.get("range")).toBe("15m");
    expect(relParams.get("from")).toBeNull();
    expect(parseTimeRangeFromSearchParams(relParams)).toEqual({
      type: "relative",
      preset: "15m",
    });

    const absRange = {
      type: "absolute" as const,
      from: "2026-12-11T14:00:00.000Z",
      to: "2026-12-11T15:30:00.000Z",
    };
    const absParams = writeTimeRangeToSearchParams(relParams, absRange);
    expect(absParams.get("q")).toBe("from events | limit 100");
    expect(absParams.get("range")).toBeNull();
    expect(absParams.get("from")).toBe("2026-12-11T14:00:00.000Z");
    expect(absParams.get("to")).toBe("2026-12-11T15:30:00.000Z");
    expect(parseTimeRangeFromSearchParams(absParams)).toEqual(absRange);

    expect(
      parseTimeRangeFromSearchParams(
        new URLSearchParams("from=2026-12-11T16:00:00Z&to=2026-12-11T14:00:00Z"),
      ),
    ).toBeNull();
  });

  it("formats compact labels for relative and absolute ranges", () => {
    expect(formatTimeRangeLabel({ type: "relative", preset: "15m" })).toBe("Last 15m");
    expect(
      formatTimeRangeLabel({
        type: "absolute",
        from: "2026-12-11T14:35:00.000Z",
        to: "2026-12-11T14:50:00.000Z",
      }),
    ).toBe("Dec 11, 14:35 – 14:50 UTC");
  });

  it("ignores invalid absolute ranges in useAppStore.setTimeRange", () => {
    const initial = useAppStore.getState().timeRange;
    useAppStore.getState().setTimeRange({ type: "relative", preset: "6h" });
    expect(useAppStore.getState().timeRange).toEqual({ type: "relative", preset: "6h" });

    // Inverted absolute range must not overwrite the current valid range.
    useAppStore.getState().setTimeRange({
      type: "absolute",
      from: "2026-12-11T16:00:00.000Z",
      to: "2026-12-11T14:00:00.000Z",
    });
    expect(useAppStore.getState().timeRange).toEqual({ type: "relative", preset: "6h" });

    useAppStore.getState().setTimeRange(initial);
  });

  it("resolves effective auto-refresh interval with absolute-range pause and explicit overrides", () => {
    const rel = normalizeTimeRange("15m");
    const abs = {
      type: "absolute" as const,
      from: "2026-12-11T14:00:00.000Z",
      to: "2026-12-11T15:30:00.000Z",
    };

    expect(resolveAutoRefreshInterval(0, rel)).toBe(false);
    expect(resolveAutoRefreshInterval(15, rel)).toBe(15_000);
    expect(resolveAutoRefreshInterval(15, abs)).toBe(false);
    expect(resolveAutoRefreshInterval(15, rel, false)).toBe(false);
    expect(resolveAutoRefreshInterval(0, rel, 5_000)).toBe(5_000);
    expect(resolveAutoRefreshInterval(15, abs, 5_000)).toBe(false);
  });
});

describe("LQL execution-time time scoping", () => {
  it("injects relative ago() predicate immediately after from stage", () => {
    const scoped = applyTimeRangeToLql(
      "from events | summarize event_count = count() by bin(timestamp, 5m) | sort bin asc",
      { type: "relative", preset: "15m" },
    );

    expect(scoped.applied).toBe(true);
    expect(scoped.query).toBe(
      "from events | where timestamp >= ago(15m) | summarize event_count = count() by bin(timestamp, 5m) | sort bin asc",
    );
    expect(scoped.parameters).toEqual({});
  });

  it("injects parameterized timestamp bounds for absolute ranges", () => {
    const scoped = applyTimeRangeToLql(
      "from events | sort timestamp desc | limit 100",
      {
        type: "absolute",
        from: "2026-12-11T14:00:00.000Z",
        to: "2026-12-11T15:30:00.000Z",
      },
    );

    expect(scoped.applied).toBe(true);
    expect(scoped.query).toBe(
      "from events | where timestamp >= $time_from and timestamp <= $time_to | sort timestamp desc | limit 100",
    );
    expect(scoped.parameters).toEqual({
      time_from: { type: "timestamp", value: "2026-12-11T14:00:00.000Z" },
      time_to: { type: "timestamp", value: "2026-12-11T15:30:00.000Z" },
    });
  });

  it("does not stack duplicate filters when query already has an explicit timestamp predicate", () => {
    const raw = 'from events | where timestamp >= ago(48h) | where level = "error" | limit 100';
    expect(hasExplicitTimestampPredicate(raw)).toBe(true);

    const scoped = applyTimeRangeToLql(raw, { type: "relative", preset: "15m" });
    expect(scoped.applied).toBe(false);
    expect(scoped.query).toBe(raw);
    expect(scoped.parameters).toEqual({});
  });

  it("ignores timestamp references inside string literals, sort, bin, and dotted attributes", () => {
    const q1 = 'from events | where message contains "timestamp" | sort timestamp desc';
    const q2 = "from events | where attrs.timestamp > 0 | summarize count() by bin(timestamp, 5m)";

    expect(hasExplicitTimestampPredicate(q1)).toBe(false);
    expect(hasExplicitTimestampPredicate(q2)).toBe(false);

    expect(applyTimeRangeToLql(q1, { type: "relative", preset: "5m" }).query).toBe(
      'from events | where timestamp >= ago(5m) | where message contains "timestamp" | sort timestamp desc',
    );
    expect(applyTimeRangeToLql(q2, { type: "relative", preset: "5m" }).applied).toBe(true);
  });

  it("rejects inverted absolute time ranges before execution", () => {
    expect(() =>
      applyTimeRangeToLql("from events | limit 10", {
        type: "absolute",
        from: "2026-12-11T16:00:00.000Z",
        to: "2026-12-11T15:00:00.000Z",
      }),
    ).toThrow("Absolute time range start must precede end");
  });
});
