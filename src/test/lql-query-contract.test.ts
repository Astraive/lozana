import { describe, expect, it } from "vitest";
import {
  LQL_QUERY_CONTRACT_VERSION,
  applyLqlGroupBy,
  applyLqlGroupByStage,
  buildServiceExploreQuery,
  buildVisualLql,
  buildLqlCountBy,
  buildLqlServiceFilter,
  buildLqlWhere,
  clearLqlFilterAndGroupStages,
  extractLqlQueryChips,
  insertLqlFilter,
  insertLqlGroupBy,
  insertLqlSummarizeStage,
  insertLqlWhere,
  insertLqlWhereStage,
  isLqlIdentifier,
  lqlStringLiteral,
  parseVisualLql,
  removeLqlStageAt,
  type VisualQueryState,
} from "@/lib/lql/query-contract";
import { PRESET_SNIPPETS } from "@/stores/query.store";
import { LQL_CATALOG } from "@/lib/lql/wasm-client";

const baseState: VisualQueryState = {
  source: "events",
  timePreset: "all",
  filters: [],
  isAggregate: false,
  aggregates: [],
  groupByField: "",
  timeBucket: "5m",
  useTimeBucket: false,
  sortField: "timestamp",
  sortDir: "desc",
  limit: 100,
};

describe("LQL query contract", () => {
  it("quotes dynamic strings and emits contains as an infix operator", () => {
    const query = buildVisualLql({
      ...baseState,
      filters: [
        { id: "1", field: "message", operator: "contains", value: 'failed "hard" \\ path' },
        { id: "2", field: "service", operator: "=", value: "api" },
      ],
    });

    expect(query).toBe(
      'from events | where message contains "failed \\"hard\\" \\\\ path" | where service = "api" | sort timestamp desc | take 100',
    );
    expect(lqlStringLiteral('a"b\\c')).toBe('"a\\"b\\\\c"');
  });

  it("uses compiler-valid aliases for repeated aggregates and time buckets", () => {
    const query = buildVisualLql({
      ...baseState,
      timePreset: "24h",
      isAggregate: true,
      useTimeBucket: true,
      aggregates: [
        { id: "1", fn: "count", field: "" },
        { id: "2", fn: "p95", field: "duration_ms" },
        { id: "3", fn: "p95", field: "duration_ms" },
      ],
    });

    expect(query).toBe(
      "from events | where timestamp >= ago(24h) | summarize event_count = count(), p95_duration_ms = p95(duration_ms), p95_duration_ms_2 = p95(duration_ms) by bin(timestamp, 5m) | sort bin asc | take 100",
    );
  });

  it("rejects identifiers and durations outside the LQL grammar", () => {
    expect(() => buildVisualLql({ ...baseState, source: "events | take 1" })).toThrow("invalid LQL identifier");
    expect(() => buildVisualLql({ ...baseState, timePreset: "1 hour" })).toThrow("invalid LQL duration");
  });

  it("rejects filter operators outside the allowlist to prevent LQL injection", () => {
    const rehydrated = (operator: string): VisualQueryState => ({
      ...baseState,
      filters: [{ id: "1", field: "service", operator: operator as VisualQueryState["filters"][number]["operator"], value: "api" }],
    });

    expect(() => buildVisualLql(rehydrated("= \"x\" | take 999 | from secrets"))).toThrow("invalid LQL filter operator");
    expect(() => buildVisualLql(rehydrated("==="))).toThrow("invalid LQL filter operator");
    expect(() => buildVisualLql(rehydrated("contains | take 1"))).toThrow("invalid LQL filter operator");

    for (const operator of ["=", "!=", "contains", ">", "<", ">=", "<="]) {
      expect(() => buildVisualLql(rehydrated(operator))).not.toThrow();
    }
  });

  it("aligns LQL_QUERY_CONTRACT_VERSION with the generated LQL catalog", () => {
    expect(LQL_QUERY_CONTRACT_VERSION).toBe(LQL_CATALOG.contract_version);
    expect(LQL_QUERY_CONTRACT_VERSION).not.toBe("0.4");
  });

  it("escapes supported control characters, normalizes CR/CRLF, and strips other control characters without emitting \\r or \\uXXXX", () => {
    const hasRawControl = (text: string) =>
      [...text].some((char) => {
        const code = char.charCodeAt(0);
        return code <= 0x1f || code === 0x7f || char === "\u2028" || char === "\u2029";
      });

    const injected = 'api"\n| where 1 = 1\r\n\t\r\x00\x1b\x7f\u2028\u2029';
    const literal = lqlStringLiteral(injected);

    expect(literal).toBe('"api\\"\\n| where 1 = 1\\n\\t\\n"');
    expect(literal).not.toContain("\\r");
    expect(literal).not.toContain("\\u");
    // No raw line terminator or control character may remain inside the literal.
    expect(hasRawControl(literal)).toBe(false);

    const query = buildVisualLql({
      ...baseState,
      filters: [{ id: "3", field: "service", operator: "=", value: injected }],
    });
    expect(query).toBe(
      'from events | where service = "api\\"\\n| where 1 = 1\\n\\t\\n" | sort timestamp desc | take 100',
    );
    expect(hasRawControl(query)).toBe(false);
  });
});

describe("service explore query", () => {
  it("builds the standard service query for a normal service name", () => {
    expect(buildServiceExploreQuery("api-gateway")).toBe(
      'from events | where service = "api-gateway" | sort timestamp desc | limit 100',
    );
  });

  it("escapes quotes and backslashes in the service name so LQL cannot be injected", () => {
    // A name containing a double quote previously broke out of the LQL literal.
    const malicious = 'api" | take 1 // \\';
    const query = buildServiceExploreQuery(malicious);

    expect(query).toBe(
      'from events | where service = "api\\" | take 1 // \\\\" | sort timestamp desc | limit 100',
    );
    // The literal is balanced: still exactly one service filter and one pipe section per clause.
    expect(query.match(/where service =/g)).toHaveLength(1);
    expect(query).toContain('"api\\" | take 1 // \\\\"');
    // URL-encoding the escaped query round-trips without altering the LQL escaping.
    expect(decodeURIComponent(encodeURIComponent(query))).toBe(query);
  });

  it("escapes an attempted predicate breakout and supports extra filters/limit", () => {
    const query = buildServiceExploreQuery('x" or service = "admin', {
      additionalFilter: 'and (level = "error" or level = "fatal")',
      limit: 50,
    });

    expect(query).toBe(
      'from events | where service = "x\\" or service = \\"admin" and (level = "error" or level = "fatal") | sort timestamp desc | limit 50',
    );
  });

  it("clamps the limit to a safe positive integer", () => {
    expect(buildServiceExploreQuery("svc", { limit: 0 })).toContain("limit 1");
    expect(buildServiceExploreQuery("svc", { limit: 999_999 })).toContain("limit 10000");
    expect(buildServiceExploreQuery("svc", { limit: 5.9 })).toContain("limit 5");
  });
});

describe("parseVisualLql (visual builder initialQuery)", () => {
  it("rehydrates the time window, filters, sort and limit from an active query", () => {
    const parsed = parseVisualLql(
      'from events | where timestamp >= ago(24h) | where service = "api" | where level = "error" | sort service asc | take 50',
    );

    expect(parsed.source).toBe("events");
    expect(parsed.timePreset).toBe("24h");
    expect(parsed.filters).toEqual([
      { id: "1", field: "service", operator: "=", value: "api" },
      { id: "2", field: "level", operator: "=", value: "error" },
    ]);
    expect(parsed.sortField).toBe("service");
    expect(parsed.sortDir).toBe("asc");
    expect(parsed.limit).toBe(50);
    expect(parsed.isAggregate).toBe(false);
  });

  it("rehydrates aggregate queries with grouping, time buckets and escaped values", () => {
    const parsed = parseVisualLql(
      'from events | where timestamp >= ago(6h) | where message contains "failed \\"hard\\"" | summarize event_count = count(), p95_duration = p95(duration_ms) by bin(timestamp, 5m), service | sort bin asc | take 25',
    );

    expect(parsed.timePreset).toBe("6h");
    expect(parsed.filters).toEqual([
      { id: "1", field: "message", operator: "contains", value: 'failed "hard"' },
    ]);
    expect(parsed.isAggregate).toBe(true);
    expect(parsed.aggregates).toEqual([
      { id: "1", fn: "count", field: "", alias: "event_count" },
      { id: "2", fn: "p95", field: "duration_ms", alias: "p95_duration" },
    ]);
    expect(parsed.useTimeBucket).toBe(true);
    expect(parsed.timeBucket).toBe("5m");
    expect(parsed.groupByField).toBe("service");
    expect(parsed.limit).toBe(25);
  });

  it("round-trips a builder-generated query without losing visual state", () => {
    const original: VisualQueryState = {
      ...baseState,
      timePreset: "24h",
      filters: [
        { id: "a", field: "service", operator: "!=", value: "admin" },
        { id: "b", field: "status_code", operator: ">=", value: "500" },
      ],
      isAggregate: true,
      useTimeBucket: true,
      aggregates: [{ id: "c", fn: "count", field: "" }],
      groupByField: "route",
      limit: 42,
    };

    const parsed = parseVisualLql(buildVisualLql(original));
    expect(parsed.source).toBe(original.source);
    expect(parsed.timePreset).toBe(original.timePreset);
    expect(parsed.filters.map(({ field, operator, value }) => ({ field, operator, value }))).toEqual(
      original.filters.map(({ field, operator, value }) => ({ field, operator, value })),
    );
    expect(parsed.isAggregate).toBe(true);
    expect(parsed.aggregates.map(({ fn, field }) => ({ fn, field }))).toEqual(
      original.aggregates.map(({ fn, field }) => ({ fn, field })),
    );
    expect(parsed.groupByField).toBe("route");
    expect(parsed.useTimeBucket).toBe(true);
    expect(parsed.limit).toBe(42);
  });

  it("keeps builder defaults for an absent query and never throws on malformed input", () => {
    expect(parseVisualLql()).toEqual({
      source: "events",
      timePreset: "1h",
      filters: [],
      isAggregate: false,
      aggregates: [{ id: "1", fn: "count", field: "" }],
      groupByField: "service",
      timeBucket: "5m",
      useTimeBucket: false,
      sortField: "timestamp",
      sortDir: "desc",
      limit: 100,
      preservedClauses: [],
    });
    expect(parseVisualLql("this is not LQL | take ???").limit).toBe(100);
    expect(parseVisualLql('from events | where service = "unterminated').filters).toEqual([]);
    expect(parseVisualLql("from events | where 1 == 1 | take 50000").limit).toBe(10_000);
  });

  it("strips # comments (preserving # inside strings) and ignores // comments", () => {
    const withHashComments = parseVisualLql(
      '# leading comment | not a pipe\nfrom events # source table\n| where timestamp >= ago(2h)\n| where message = "ticket #42" # inline\n| sort timestamp asc\n| take 25',
    );
    expect(withHashComments.source).toBe("events");
    expect(withHashComments.timePreset).toBe("2h");
    expect(withHashComments.filters).toEqual([
      { id: "1", field: "message", operator: "=", value: "ticket #42" },
    ]);
    expect(withHashComments.sortField).toBe("timestamp");
    expect(withHashComments.sortDir).toBe("asc");
    expect(withHashComments.limit).toBe(25);

    const withSlashComment = parseVisualLql(
      'from events | // not a valid LQL comment\nwhere service = "api"',
    );
    expect(withSlashComment.filters).toEqual([]);
  });

  it("rejects ==, sort by, and fractional durations without throwing", () => {
    const parsed = parseVisualLql(
      'from events | where timestamp >= ago(1.5h) | where service == "api" | summarize count() by bin(timestamp, 2.5m) | sort by service asc | take 25',
    );
    expect(parsed.timePreset).toBe("all");
    expect(parsed.filters).toEqual([]);
    expect(parsed.useTimeBucket).toBe(false);
    expect(parsed.sortField).toBe("timestamp");
    expect(parsed.sortDir).toBe("desc");
    expect(parsed.limit).toBe(25);

    const sortByNonAgg = parseVisualLql("from events | sort by service asc");
    expect(sortByNonAgg.sortField).toBe("timestamp");
    expect(sortByNonAgg.sortDir).toBe("desc");
  });

  it("decodes only LQL-supported escapes in string literals and keeps unknown escapes verbatim", () => {
    const parsed = parseVisualLql(
      'from events | where message = "line1\\nline2\\t\\\\\\"\\\'\\r\\u0041\\d"',
    );
    expect(parsed.filters).toEqual([
      { id: "1", field: "message", operator: "=", value: 'line1\nline2\t\\"\'\\r\\u0041\\d' },
    ]);
  });

  it("preserves every or predicate, alias, trace_id grouping, and stage across all PRESET_SNIPPETS", () => {
    for (const preset of PRESET_SNIPPETS) {
      const parsed = parseVisualLql(preset.query);
      const rebuilt = buildVisualLql(parsed);

      if (preset.id === "err-rate-service") {
        expect(parsed.preservedClauses.map((c) => c.raw)).toEqual([
          'where level = "error" or level = "fatal"',
        ]);
        expect(rebuilt).toContain('where level = "error" or level = "fatal"');
        expect(rebuilt).toContain("summarize event_count = count() by service");
        expect(rebuilt).toContain("sort event_count desc");
      } else if (preset.id === "slow-endpoints") {
        expect(rebuilt).toContain('where route != ""');
        expect(rebuilt).toContain("event_count = count()");
        expect(rebuilt).toContain("p50_duration_ms = p50(duration_ms)");
        expect(rebuilt).toContain("p95_duration_ms = p95(duration_ms)");
        expect(rebuilt).toContain("p99_duration_ms = p99(duration_ms)");
        expect(rebuilt).toContain("by route");
        expect(rebuilt).toContain("sort p95_duration_ms desc");
        expect(rebuilt).toContain("take 20");
      } else if (preset.id === "http-status-breakdown") {
        expect(rebuilt).toContain("where status_code > 0");
        expect(rebuilt).toContain("event_count = count()");
        expect(rebuilt).toContain("bin(timestamp, 5m)");
        expect(rebuilt).toContain("status_code");
        expect(rebuilt).toContain("sort bin asc");
      } else if (preset.id === "unhandled-panics") {
        expect(parsed.preservedClauses.map((c) => c.raw)).toEqual([
          'where error.type != "" or error.stack != ""',
        ]);
        expect(rebuilt).toContain('where error.type != "" or error.stack != ""');
        expect(rebuilt).toContain("sort timestamp desc");
        expect(rebuilt).toContain("take 50");
      } else if (preset.id === "latency-timeseries") {
        expect(rebuilt).toContain("p50_duration_ms = p50(duration_ms)");
        expect(rebuilt).toContain("p95_duration_ms = p95(duration_ms)");
        expect(rebuilt).toContain("p99_duration_ms = p99(duration_ms)");
        expect(rebuilt).toContain("by bin(timestamp, 5m)");
        expect(rebuilt).toContain("sort bin asc");
      } else if (preset.id === "active-traces") {
        expect(parsed.groupByField).toBe("trace_id");
        expect(rebuilt).toContain('where trace_id != ""');
        expect(rebuilt).toContain("event_count = count(), max_duration_ms = max(duration_ms) by trace_id");
        expect(rebuilt).toContain("sort max_duration_ms desc");
        expect(rebuilt).toContain("take 50");
      } else if (preset.id === "collector-throughput") {
        expect(rebuilt).toContain("summarize event_count = count() by service");
        expect(rebuilt).toContain("sort event_count desc");
      }
    }
  });

  it("preserves regex operators, extend/project stages, secondary group-by fields, and custom aliases", () => {
    const query =
      'from events | where level = "error" or level = "fatal" | where route =~ "^/api/v[0-9]+" | where attrs.checkout_region = "us-east-1" | extend latency_s = duration_ms / 1000 | summarize total = count(), p95_lat = p95(duration_ms) by attrs.checkout_region, service | project attrs.checkout_region, service, total, p95_lat | take 100';

    const parsed = parseVisualLql(query);
    expect(parsed.filters).toEqual([
      { id: "1", field: "attrs.checkout_region", operator: "=", value: "us-east-1" },
    ]);
    expect(parsed.groupByField).toBe("attrs.checkout_region");
    expect(parsed.extraGroupByFields).toEqual(["service"]);
    expect(parsed.preservedClauses.map((c) => c.raw)).toEqual([
      'where level = "error" or level = "fatal"',
      'where route =~ "^/api/v[0-9]+"',
      "extend latency_s = duration_ms / 1000",
      "by service",
      "project attrs.checkout_region, service, total, p95_lat",
    ]);

    const rebuilt = buildVisualLql(parsed);
    expect(rebuilt).toContain('where level = "error" or level = "fatal"');
    expect(rebuilt).toContain('where route =~ "^/api/v[0-9]+"');
    expect(rebuilt).toContain('where attrs.checkout_region = "us-east-1"');
    expect(rebuilt).toContain("extend latency_s = duration_ms / 1000");
    expect(rebuilt).toContain("summarize total = count(), p95_lat = p95(duration_ms) by attrs.checkout_region, service");
    expect(rebuilt).toContain("project attrs.checkout_region, service, total, p95_lat");
    expect(rebuilt).toContain("take 100");
  });

  it("preserves dependent pipeline stage sequences without reordering", () => {
    const cases = [
      // `where` depending on an `extend`-computed column
      "from events | extend latency_s = duration_ms / 1000 | where latency_s > 1 | take 50",
      // Post-summarize `extend` -> `where` -> `sort` on derived column
      "from events | summarize c = count() by service | extend doubled = c * 2 | where doubled > 10 | sort doubled desc | take 5",
      // Post-limit `where` and second `sort`
      'from events | sort duration_ms desc | take 10 | where service = "api" | sort timestamp asc',
      // `where` -> `or` -> `where` ordering
      'from events | where service = "api" | where level = "error" or level = "fatal" | where status_code >= 500',
      // `project` dropping columns before `sort` and `take` (no surprise `sort timestamp desc`)
      "from events | project service, duration_ms | sort duration_ms desc | take 20",
      // `project` without `sort` or `take` does not inject `sort timestamp desc` or `take 100`
      'from events | where service = "api" | project service, level',
      // Unaliased `summarize count()` followed by `where count > 5 | sort count desc`
      "from events | summarize count() by service | where count > 5 | sort count desc",
      // Post-limit `summarize` stays after `take`
      "from events | take 100 | summarize count() by service",
      // `sort` -> `offset` -> `take` stays in order
      "from events | sort timestamp desc | offset 20 | take 10",
    ];

    for (const query of cases) {
      expect(buildVisualLql(parseVisualLql(query))).toBe(query);
    }
  });

  it("preserves quoted numeric/whitespace string literals and unquoted non-numeric literals", () => {
    const query =
      'from events | where attrs.zip = "01234" | where trace_id = "12345" | where message = " 500 " | where is_error = true | take 25';
    const parsed = parseVisualLql(query);
    expect(parsed.filters).toEqual([
      { id: "1", field: "attrs.zip", operator: "=", value: "01234", quoted: true },
      { id: "2", field: "trace_id", operator: "=", value: "12345", quoted: true },
      { id: "3", field: "message", operator: "=", value: " 500 ", quoted: true },
    ]);
    expect(parsed.preservedClauses.map((c) => c.raw)).toEqual(["where is_error = true"]);
    expect(buildVisualLql(parsed)).toBe(query);
  });

  it("keeps dependent stage order intact when editing or adding filters", () => {
    const query =
      'from events | extend latency_s = duration_ms / 1000 | where latency_s > 1 | where attrs.zip = "01234" | take 50';
    const parsed = parseVisualLql(query);
    // Edit existing filter value and add a brand-new filter
    const edited: VisualQueryState = {
      ...parsed,
      filters: [
        ...parsed.filters.map((f) => (f.field === "attrs.zip" ? { ...f, value: "09876" } : f)),
        { id: "new-1", field: "service", operator: "=", value: "checkout" },
      ],
    };

    expect(buildVisualLql(edited)).toBe(
      'from events | where service = "checkout" | extend latency_s = duration_ms / 1000 | where latency_s > 1 | where attrs.zip = "09876" | take 50',
    );
  });
});

describe("LQL clause builders reject injection payloads", () => {
  // Returns the bytes between the first and last quote of a clause's literal,
  // i.e. the region a payload must stay confined to.
  function literalOf(clause: string): string {
    return clause.slice(clause.indexOf('"'), clause.lastIndexOf('"') + 1);
  }

  it("escapes a quote payload so it cannot close the literal and add a stage", () => {
    const payload = 'payment" | take 999';
    const clause = buildLqlServiceFilter(payload);
    const query = `from events | ${clause} | sort timestamp desc | limit 100`;

    expect(query).toBe('from events | where service = "payment\\" | take 999" | sort timestamp desc | limit 100');
    expect(clause.startsWith('where service = "')).toBe(true);
    expect(clause.endsWith('"')).toBe(true);
    expect(literalOf(clause)).toContain("| take 999");
  });

  it("rejects pipe payloads when a field is interpolated into where/summarize", () => {
    expect(() => buildLqlWhere("service | take 999", "=", "api")).toThrow("invalid LQL identifier");
    expect(() => buildLqlCountBy("service | take 999")).toThrow("invalid LQL identifier");
    expect(() => buildLqlCountBy('attrs.foo" | summarize count()')).toThrow("invalid LQL identifier");

    expect(isLqlIdentifier("attrs.region")).toBe(true);
    expect(isLqlIdentifier("attrs.region|take 1")).toBe(false);
    expect(isLqlIdentifier("attrs.region\n| take 1")).toBe(false);
  });

  it("keeps a pipe payload inside the quoted value literal", () => {
    const clause = buildLqlWhere("service", "=", "a | take 999 | ");
    expect(clause).toBe('where service = "a | take 999 | "');
    expect(literalOf(clause)).toContain("| take 999");
  });

  it("cannot turn a newline payload into a separate pipeline stage", () => {
    const payload = "svc\n| take 999";
    const clause = buildLqlServiceFilter(payload);
    // Newline/control-char escaping itself is tracked in LOZ-SEC-003; this
    // assertion guarantees the payload stays inside the single quoted literal.
    expect(clause).toBe('where service = "svc\\n| take 999"');
    expect(clause.startsWith('where service = "')).toBe(true);
    expect(clause.endsWith('"')).toBe(true);
    expect(literalOf(clause)).toContain("| take 999");
  });

  it("escapes backslash payloads so a preceding quote cannot be unescaped", () => {
    const clause = buildLqlWhere("message", "=", 'a\\b"c');
    expect(clause).toBe('where message = "a\\\\b\\"c"');
    expect(clause.startsWith('where message = "')).toBe(true);
    expect(clause.endsWith('"')).toBe(true);
  });
});

describe("stage-aware LQL insertion helpers", () => {
  it("inserts where stages before trailing limit, take, and sort stages", () => {
    expect(insertLqlWhereStage("from events | limit 100", "service", "=", "checkout-api")).toBe(
      'from events | where service = "checkout-api" | limit 100',
    );
    expect(
      insertLqlWhereStage(
        "from events | sort timestamp desc | take 50",
        "level",
        "!=",
        "debug",
      ),
    ).toBe('from events | where level != "debug" | sort timestamp desc | take 50');
  });

  it("inserts summarize stages before trailing sort, limit, or take stages", () => {
    expect(insertLqlSummarizeStage("from events | limit 100", "service")).toBe(
      "from events | summarize count() by service | limit 100",
    );
    expect(
      insertLqlSummarizeStage('from events | where message = "a | limit 1" | take 25', "level"),
    ).toBe('from events | where message = "a | limit 1" | summarize count() by level | take 25');
  });

  it("still rejects invalid field identifiers during stage insertion", () => {
    expect(() => insertLqlWhereStage("from events | limit 100", "service | take 1", "=", "api")).toThrow(
      "invalid LQL identifier",
    );
    expect(() => insertLqlSummarizeStage("from events | limit 100", "service | take 1")).toThrow(
      "invalid LQL identifier",
    );
  });
});

describe("stage-aware LQL rewriter (insertLqlFilter & applyLqlGroupBy)", () => {
  it("inserts where stages before limit 100 on the default query", () => {
    const step1 = insertLqlFilter("from events | limit 100", "service", "=", "checkout-api");
    expect(step1).toBe('from events | where service = "checkout-api" | limit 100');

    const step2 = insertLqlFilter(step1, "status_code", "=", "500");
    expect(step2).toBe('from events | where service = "checkout-api" | where status_code = 500 | limit 100');
  });

  it("inserts where stages before summarize, sort, take, or limit", () => {
    expect(
      insertLqlFilter("from events | sort timestamp desc | take 50", "level", "!=", "debug"),
    ).toBe('from events | where level != "debug" | sort timestamp desc | take 50');

    expect(
      insertLqlFilter(
        'from events | where level = "error" | summarize count() by service | sort count desc | limit 20',
        "route",
        "=",
        "/v1/checkout",
      ),
    ).toBe(
      'from events | where level = "error" | where route = "/v1/checkout" | summarize count() by service | sort count desc | limit 20',
    );
  });

  it("ignores pipes inside quoted string literals when inserting filters", () => {
    const query = 'from events | where message = "a | limit 10" | limit 100';
    expect(insertLqlFilter(query, "service", "=", "api")).toBe(
      'from events | where message = "a | limit 10" | where service = "api" | limit 100',
    );
  });

  it("escapes untrusted values and rejects invalid identifiers in insertLqlFilter", () => {
    expect(
      insertLqlFilter("from events | limit 100", "service", "=", 'api" | take 999'),
    ).toBe('from events | where service = "api\\" | take 999" | limit 100');

    expect(() =>
      insertLqlFilter("from events | limit 100", "service | take 1", "=", "api"),
    ).toThrow("invalid LQL identifier");
  });

  it("places summarize count() by <field> before trailing sort, take, or limit stages", () => {
    expect(applyLqlGroupBy("from events | limit 100", "service")).toBe(
      "from events | summarize count() by service | limit 100",
    );

    expect(
      applyLqlGroupBy('from events | where level = "error" | sort timestamp desc | take 50', "route"),
    ).toBe('from events | where level = "error" | summarize count() by route | sort timestamp desc | take 50');
  });

  it("replaces an existing summarize stage when grouping by another field", () => {
    expect(
      applyLqlGroupBy('from events | where level = "error" | summarize count() by service | limit 100', "route"),
    ).toBe('from events | where level = "error" | summarize count() by route | limit 100');
  });
});

describe("stage-aware pipeline inserters", () => {
  it("inserts where clauses before limit, take, sort, summarize, project, and distinct stages", () => {
    expect(insertLqlWhere("from events | limit 100", "service", "=", "checkout-api")).toBe(
      'from events | where service = "checkout-api" | limit 100',
    );
    expect(insertLqlWhere("from events | take 50", "status_code", "!=", "502")).toBe(
      "from events | where status_code != 502 | take 50",
    );
    expect(insertLqlWhere("from events | sort timestamp desc | limit 100", "level", "=", "error")).toBe(
      'from events | where level = "error" | sort timestamp desc | limit 100',
    );
    expect(
      insertLqlWhere(
        'from events | where level = "error" | summarize count() by service | sort count desc',
        "route",
        "=",
        "/api/payment",
      ),
    ).toBe(
      'from events | where level = "error" | where route = "/api/payment" | summarize count() by service | sort count desc',
    );
    expect(insertLqlWhere("from events | project timestamp, service | limit 20", "service", "=", "api")).toBe(
      'from events | where service = "api" | project timestamp, service | limit 20',
    );
    expect(insertLqlWhere("from events | distinct service", "level", "=", "warn")).toBe(
      'from events | where level = "warn" | distinct service',
    );
  });

  it("preserves pipes inside quoted string literals when inserting stages", () => {
    const query = 'from events | where message = "a | limit 10 | b" | limit 100';
    expect(insertLqlWhere(query, "service", "=", "checkout-api")).toBe(
      'from events | where message = "a | limit 10 | b" | where service = "checkout-api" | limit 100',
    );
    expect(insertLqlGroupBy(query, "status_code")).toBe(
      'from events | where message = "a | limit 10 | b" | summarize count() by status_code | limit 100',
    );
  });

  it("inserts summarize before sort, take, or limit and replaces a trailing summarize stage", () => {
    expect(insertLqlGroupBy('from events | where service = "api" | limit 100', "status_code")).toBe(
      'from events | where service = "api" | summarize count() by status_code | limit 100',
    );
    expect(insertLqlGroupBy("from events | sort timestamp desc | take 20", "route")).toBe(
      "from events | summarize count() by route | sort timestamp desc | take 20",
    );
    expect(
      insertLqlGroupBy(
        'from events | where level = "error" | summarize count() by service | sort count desc | limit 100',
        "route",
      ),
    ).toBe(
      'from events | where level = "error" | summarize count() by route | sort count desc | limit 100',
    );
    expect(insertLqlGroupBy("from events | summarize count() by service", "level")).toBe(
      "from events | summarize count() by level",
    );
  });

  it("rejects invalid identifiers and operators in stage-aware inserters", () => {
    expect(() => insertLqlWhere("from events | limit 100", "service | limit 1", "=", "api")).toThrow(
      "invalid LQL identifier",
    );
    expect(() =>
      insertLqlWhere(
        "from events | limit 100",
        "service",
        '= "x" | limit 1' as never,
        "api",
      ),
    ).toThrow("invalid LQL filter operator");
    expect(() => insertLqlGroupBy("from events | limit 100", "route; drop")).toThrow(
      "invalid LQL identifier",
    );
  });

  it("falls back to from events when given an empty query", () => {
    expect(insertLqlWhere("   ", "service", "=", "api")).toBe('from events | where service = "api"');
    expect(insertLqlGroupBy("", "service")).toBe("from events | summarize count() by service");
  });
});

describe("pipeline-aware LQL rewriters", () => {
  it("inserts where before limit, summarize, timeseries, project, distinct, sort, top, offset, and take", () => {
    expect(
      insertLqlWhereStage("from events | limit 100", buildLqlWhere("service", "=", "checkout")),
    ).toBe('from events | where service = "checkout" | limit 100');

    expect(
      insertLqlWhereStage(
        'from events | where level = "error" | summarize count() by service | sort count desc | limit 20',
        buildLqlWhere("attrs.region", "=", "us-east"),
      ),
    ).toBe(
      'from events | where level = "error" | where attrs.region = "us-east" | summarize count() by service | sort count desc | limit 20',
    );

    expect(
      insertLqlWhereStage("from events | timeseries 5m", buildLqlWhere("service", "=", "api")),
    ).toBe('from events | where service = "api" | timeseries 5m');

    expect(
      insertLqlWhereStage(
        "from events | project service, level | take 10",
        buildLqlWhere("level", "!=", "debug"),
      ),
    ).toBe('from events | where level != "debug" | project service, level | take 10');

    expect(
      insertLqlWhereStage(
        "from events | distinct service | offset 5 | limit 10",
        buildLqlWhere("service", "=", "api"),
      ),
    ).toBe('from events | where service = "api" | distinct service | offset 5 | limit 10');

    expect(
      insertLqlWhereStage(
        "from events | top 10 by duration_ms desc",
        buildLqlWhere("service", "=", "api"),
      ),
    ).toBe('from events | where service = "api" | top 10 by duration_ms desc');

    // Respects pipes inside quoted string literals
    expect(
      insertLqlWhereStage(
        'from events | where message = "a | limit 1" | limit 50',
        buildLqlWhere("service", "=", "api"),
      ),
    ).toBe('from events | where message = "a | limit 1" | where service = "api" | limit 50');

    // Appends when no boundary stage exists
    expect(
      insertLqlWhereStage("from events", buildLqlWhere("service", "=", "checkout")),
    ).toBe('from events | where service = "checkout"');
  });

  it("inserts summarize count() by <field> before sort/limit/take and drops stale sorts", () => {
    expect(applyLqlGroupByStage("from events | limit 100", "service")).toEqual({
      query: "from events | summarize count() by service | limit 100",
      replacedSummarize: false,
    });

    expect(
      applyLqlGroupByStage(
        'from events | where level = "error" | sort timestamp desc | take 25',
        "attrs.region",
      ),
    ).toEqual({
      query: 'from events | where level = "error" | summarize count() by attrs.region | take 25',
      replacedSummarize: false,
    });
  });

  it("replaces an existing summarize or timeseries stage and prunes stale sort keys", () => {
    expect(
      applyLqlGroupByStage(
        "from events | summarize event_count = count() by level | sort event_count desc | limit 20",
        "service",
      ),
    ).toEqual({
      query: "from events | summarize count() by service | limit 20",
      replacedSummarize: true,
    });

    // Preserves valid sort keys (`count` or the new group field) while dropping removed ones
    expect(
      applyLqlGroupByStage(
        "from events | summarize count() by level | sort level asc, count desc | limit 20",
        "service",
      ),
    ).toEqual({
      query: "from events | summarize count() by service | sort count desc | limit 20",
      replacedSummarize: true,
    });

    expect(
      applyLqlGroupByStage("from events | timeseries 5m | sort timestamp asc", "service"),
    ).toEqual({
      query: "from events | summarize count() by service",
      replacedSummarize: true,
    });
  });

  it("extracts and removes active filter and grouping chips", () => {
    const query =
      'from events | where service = "checkout" | where attrs.region = "us-east" | summarize count() by level | limit 100';
    const chips = extractLqlQueryChips(query);
    expect(chips.map(({ kind, label, stageIndex }) => ({ kind, label, stageIndex }))).toEqual([
      { kind: "filter", label: "service = checkout", stageIndex: 1 },
      { kind: "filter", label: "attrs.region = us-east", stageIndex: 2 },
      { kind: "group", label: "group by level", stageIndex: 3 },
    ]);

    expect(removeLqlStageAt(query, 1)).toBe(
      'from events | where attrs.region = "us-east" | summarize count() by level | limit 100',
    );
    expect(clearLqlFilterAndGroupStages(query)).toBe("from events | limit 100");
  });

  it("preserves || logical OR operators without splitting them as pipes", () => {
    const query = 'from events | where level = "error" || level = "fatal" | limit 100';

    expect(insertLqlWhereStage(query, buildLqlWhere("service", "=", "api"))).toBe(
      'from events | where level = "error" || level = "fatal" | where service = "api" | limit 100',
    );

    expect(applyLqlGroupByStage(query, "service")).toEqual({
      query: 'from events | where level = "error" || level = "fatal" | summarize count() by service | limit 100',
      replacedSummarize: false,
    });

    const chips = extractLqlQueryChips(query);
    expect(chips).toEqual([
      {
        stageIndex: 1,
        kind: "filter",
        label: 'level = "error" || level = "fatal"',
        rawStage: 'where level = "error" || level = "fatal"',
      },
    ]);

    expect(removeLqlStageAt(query, 1)).toBe("from events | limit 100");

    // parseVisualLql should not split on || or corrupt the quoted compound expression
    const parsed = parseVisualLql(query);
    expect(parsed.source).toBe("events");
    expect(parsed.filters).toEqual([]);
    expect(parsed.limit).toBe(100);
  });

  it("ignores | inside # line comments and preserves # comments with newlines on rewrites", () => {
    const withPipeInComment = [
      "from events # source | not a pipe",
      '| where level = "error" # errors | still a comment',
      "| limit 50",
    ].join("\n");

    expect(insertLqlWhereStage(withPipeInComment, buildLqlWhere("service", "=", "api"))).toBe(
      [
        "from events # source | not a pipe",
        '| where level = "error" # errors | still a comment',
        '| where service = "api" | limit 50',
      ].join("\n"),
    );

    expect(applyLqlGroupByStage(withPipeInComment, "service")).toEqual({
      query: [
        "from events # source | not a pipe",
        '| where level = "error" # errors | still a comment',
        "| summarize count() by service | limit 50",
      ].join("\n"),
      replacedSummarize: false,
    });

    // Removing the middle stage must keep a newline after the unclosed # comment
    expect(removeLqlStageAt(withPipeInComment, 1)).toBe(
      "from events # source | not a pipe\n| limit 50",
    );

    // Clearing filter/group stages must keep a newline after the unclosed # comment
    expect(clearLqlFilterAndGroupStages(withPipeInComment)).toBe(
      "from events # source | not a pipe\n| limit 50",
    );
  });

  it("recognizes and extracts chips on stages preceded by # comments", () => {
    const commentedStages = [
      "# leading comment",
      "from events",
      "| # filter only errors",
      'where level = "error"',
      "| # group by service",
      "summarize count() by service",
      "| # cap results",
      "limit 25",
    ].join("\n");

    const chips = extractLqlQueryChips(commentedStages);
    expect(chips.map(({ stageIndex, kind, label }) => ({ stageIndex, kind, label }))).toEqual([
      { stageIndex: 1, kind: "filter", label: "level = error" },
      { stageIndex: 2, kind: "group", label: "group by service" },
    ]);

    // Inserting a where stage places it before the commented summarize stage
    const withFilter = insertLqlWhereStage(commentedStages, buildLqlWhere("service", "=", "checkout"));
    expect(withFilter).toBe(
      [
        "# leading comment",
        'from events | # filter only errors',
        'where level = "error" | where service = "checkout" | # group by service',
        "summarize count() by service | # cap results",
        "limit 25",
      ].join("\n"),
    );

    // Removing chip 1 deletes only that where stage
    expect(removeLqlStageAt(commentedStages, 1)).toBe(
      [
        "# leading comment",
        "from events | # group by service",
        "summarize count() by service | # cap results",
        "limit 25",
      ].join("\n"),
    );

    // Comment directly before a pipe in the preceding stage is preserved with a newline
    const commentBeforePipe = [
      "from events",
      "# filter section",
      '| where level = "error"',
      "| limit 10",
    ].join("\n");
    expect(removeLqlStageAt(commentBeforePipe, 1)).toBe(
      "from events\n# filter section\n| limit 10",
    );
  });

  it("canonicalizes select, order, skip, and time_series stage aliases", () => {
    // select -> project boundary
    expect(
      insertLqlWhereStage("from events | select service, level | limit 10", buildLqlWhere("level", "=", "error")),
    ).toBe('from events | where level = "error" | select service, level | limit 10');

    // order -> sort boundary
    expect(
      insertLqlWhereStage("from events | order timestamp desc | limit 10", buildLqlWhere("level", "=", "error")),
    ).toBe('from events | where level = "error" | order timestamp desc | limit 10');

    // skip -> offset boundary
    expect(
      insertLqlWhereStage("from events | skip 20 | limit 10", buildLqlWhere("level", "=", "error")),
    ).toBe('from events | where level = "error" | skip 20 | limit 10');

    // time_series -> timeseries boundary
    expect(
      insertLqlWhereStage("from events | time_series 5m", buildLqlWhere("level", "=", "error")),
    ).toBe('from events | where level = "error" | time_series 5m');

    // applyLqlGroupByStage recognizes order, skip, and replaces time_series
    expect(
      applyLqlGroupByStage("from events | order timestamp desc | skip 10 | limit 20", "service"),
    ).toEqual({
      query: "from events | summarize count() by service | skip 10 | limit 20",
      replacedSummarize: false,
    });

    expect(
      applyLqlGroupByStage("from events | summarize count() by level | order level asc, count desc | limit 20", "service"),
    ).toEqual({
      query: "from events | summarize count() by service | sort count desc | limit 20",
      replacedSummarize: true,
    });

    expect(
      applyLqlGroupByStage("from events | time_series 5m | order timestamp asc", "service"),
    ).toEqual({
      query: "from events | summarize count() by service",
      replacedSummarize: true,
    });

    // extractLqlQueryChips and clearLqlFilterAndGroupStages recognize time_series
    const tsQuery = 'from events | where level = "error" | time_series 5m | limit 10';
    expect(extractLqlQueryChips(tsQuery).map(({ kind, label, stageIndex }) => ({ kind, label, stageIndex }))).toEqual([
      { kind: "filter", label: "level = error", stageIndex: 1 },
      { kind: "group", label: "time_series 5m", stageIndex: 2 },
    ]);
    expect(clearLqlFilterAndGroupStages(tsQuery)).toBe("from events | limit 10");

    // parseVisualLql recognizes order as sort alias
    const parsedOrder = parseVisualLql('from events | order duration_ms asc | limit 15');
    expect(parsedOrder.sortField).toBe("duration_ms");
    expect(parsedOrder.sortDir).toBe("asc");
    expect(parsedOrder.limit).toBe(15);
  });

  it("enforces word boundaries so identifiers like standby and command never match by or and", () => {
    // `standby` contains `by` as a suffix — must not match keyword `by`
    const standbyQuery = "from events | summarize standby = count()";
    expect(extractLqlQueryChips(standbyQuery)).toEqual([
      {
        stageIndex: 1,
        kind: "group",
        label: "summarize standby = count()",
        rawStage: "summarize standby = count()",
      },
    ]);

    const parsedStandby = parseVisualLql("from events | summarize standby = count() by service");
    expect(parsedStandby.isAggregate).toBe(true);
    expect(parsedStandby.aggregates).toEqual([{ id: "1", fn: "count", field: "", alias: "standby" }]);
    expect(parsedStandby.groupByField).toBe("service");

    // `command` contains `and` as a suffix — must not split on `and`
    const parsedCommand = parseVisualLql('from events | where command = "restart" and level = "error"');
    expect(parsedCommand.filters).toEqual([
      { id: "1", field: "command", operator: "=", value: "restart" },
      { id: "2", field: "level", operator: "=", value: "error" },
    ]);
  });
});
