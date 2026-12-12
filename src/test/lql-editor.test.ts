import { describe, it, expect, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import {
  LQL_KEYWORDS,
  LQL_AGGREGATES,
  LQL_FUNCTIONS,
  LQL_OPERATORS,
  LQL_CANONICAL_FIELDS,
} from "@/lib/lql/monaco-lql";

const COMPILER_FUNCTIONS = [
  "ago",
  "bin",
  "now",
  "coalesce",
  "if",
  "isempty",
  "isnotempty",
  "strlen",
  "tolower",
  "toupper",
  "trim",
  "substring",
  "replace",
  "split",
  "array_length",
  "typeof",
  "to_string",
  "to_int",
  "to_float",
  "abs",
  "round",
  "floor",
  "ceil",
  "log",
  "sqrt",
];

describe("Monaco LQL Grammar & Tokens", () => {
  it("defines all essential LQL pipeline keywords", () => {
    expect(LQL_KEYWORDS).toContain("from");
    expect(LQL_KEYWORDS).toContain("where");
    expect(LQL_KEYWORDS).toContain("summarize");
    expect(LQL_KEYWORDS).toContain("by");
    expect(LQL_KEYWORDS).toContain("sort");
    expect(LQL_KEYWORDS).toContain("nulls");
    expect(LQL_KEYWORDS).toContain("take");
    expect(LQL_KEYWORDS).toContain("distinct");
    expect(LQL_KEYWORDS).toContain("project");
    expect(LQL_KEYWORDS).toContain("extend");
  });

  it("defines standard LQL aggregate functions", () => {
    expect(LQL_AGGREGATES).toContain("count");
    expect(LQL_AGGREGATES).toContain("p50");
    expect(LQL_AGGREGATES).not.toContain("p90");
    expect(LQL_AGGREGATES).toContain("p95");
    expect(LQL_AGGREGATES).toContain("p99");
    expect(LQL_AGGREGATES).toContain("avg");
    expect(LQL_AGGREGATES).toContain("sum");
    expect(LQL_AGGREGATES).toContain("dcount");
  });

  it("matches the 25 built-in scalar functions from the LQL compiler", () => {
    expect(LQL_FUNCTIONS).toHaveLength(25);
    for (const fn of COMPILER_FUNCTIONS) {
      expect(LQL_FUNCTIONS).toContain(fn);
    }
    expect(LQL_FUNCTIONS).not.toContain("contains");
    expect(LQL_FUNCTIONS).not.toContain("lower");
    expect(LQL_FUNCTIONS).not.toContain("upper");
    expect(LQL_FUNCTIONS).not.toContain("concat");
    expect(LQL_FUNCTIONS).not.toContain("format");
  });

  it("defines keyword comparison operators separately from functions and symbolic operators", () => {
    expect(LQL_OPERATORS).toContain("contains");
    expect(LQL_OPERATORS).toContain("has");
    expect(LQL_OPERATORS).toContain("startswith");
    expect(LQL_OPERATORS).toContain("endswith");
    expect(LQL_OPERATORS).toContain("matches");
    expect(LQL_OPERATORS).not.toContain("like");
    expect(LQL_OPERATORS).not.toContain("=~");
    expect(LQL_OPERATORS).not.toContain("!~");
  });

  it("registers Monarch rules for integer durations, =~ and !~, and # line comments", async () => {
    vi.resetModules();
    const { registerLqlLanguage } = await import("@/lib/lql/monaco-lql");
    let capturedTokensProvider: MonacoType.languages.IMonarchLanguage | undefined;
    let capturedLanguageConfig: MonacoType.languages.LanguageConfiguration | undefined;

    const monaco = {
      languages: {
        register: vi.fn(),
        setMonarchTokensProvider: vi.fn((_id: string, provider: MonacoType.languages.IMonarchLanguage) => {
          capturedTokensProvider = provider;
        }),
        setLanguageConfiguration: vi.fn((_id: string, config: MonacoType.languages.LanguageConfiguration) => {
          capturedLanguageConfig = config;
        }),
        registerDocumentFormattingEditProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
      editor: {
        defineTheme: vi.fn(),
      },
    } as unknown as typeof MonacoType;

    registerLqlLanguage(monaco);

    expect(capturedTokensProvider).toBeDefined();
    const rootRules = capturedTokensProvider!.tokenizer.root as Array<[RegExp, string]>;
    const durationRule = rootRules.find((rule) => Array.isArray(rule) && rule[1] === "number.duration");
    const comparisonRule = rootRules.find((rule) => Array.isArray(rule) && rule[1] === "operator.comparison");
    const whitespaceRules = capturedTokensProvider!.tokenizer.whitespace as Array<[RegExp, string]>;
    const commentRule = whitespaceRules.find((rule) => Array.isArray(rule) && rule[1] === "comment");

    const matchAtStart = (rule: [RegExp, string] | undefined, input: string) =>
      rule ? new RegExp(`^(?:${rule[0].source})`).exec(input)?.[0] ?? null : null;

    expect(matchAtStart(durationRule, "5m")).toBe("5m");
    expect(matchAtStart(durationRule, "500ms")).toBe("500ms");
    expect(matchAtStart(durationRule, "1.5h")).toBeNull();

    expect(matchAtStart(comparisonRule, "=~")).toBe("=~");
    expect(matchAtStart(comparisonRule, "!~")).toBe("!~");
    expect(matchAtStart(comparisonRule, "==")).toBe("=");

    expect(matchAtStart(commentRule, "# lql comment")).toBe("# lql comment");
    expect(matchAtStart(commentRule, "// not a comment")).toBeNull();
    expect(capturedTokensProvider!.tokenizer.comment).toBeUndefined();

    expect(capturedLanguageConfig?.comments).toEqual({ lineComment: "#" });
  });

  it("defines canonical Loza wide-event fields", () => {
    expect(LQL_CANONICAL_FIELDS).toContain("event_id");
    expect(LQL_CANONICAL_FIELDS).toContain("timestamp");
    expect(LQL_CANONICAL_FIELDS).toContain("service");
    expect(LQL_CANONICAL_FIELDS).toContain("level");
    expect(LQL_CANONICAL_FIELDS).toContain("duration_ms");
    expect(LQL_CANONICAL_FIELDS).toContain("trace_id");
    expect(LQL_CANONICAL_FIELDS).toContain("status_code");
    expect(LQL_CANONICAL_FIELDS).toContain("attrs");
    expect(LQL_CANONICAL_FIELDS).toContain("checkpoints");
  });
});
