import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import { LQL_MANIFEST } from "@/lib/lql/lql-manifest.generated";
import {
  LQL_AGGREGATES,
  LQL_CANONICAL_FIELDS,
  LQL_DURATION_UNITS,
  LQL_FUNCTIONS,
  LQL_KEYWORDS,
  LQL_LANGUAGE_ID,
  LQL_OPERATORS,
  createLqlLanguageConfiguration,
  createLqlMonarchTokensProvider,
} from "@/lib/lql/monaco-lql";
import {
  buildFunctionSnippet,
  formatFunctionSignature,
} from "@/lib/lql/completion-provider";

interface TokenResult {
  text: string;
  token: string;
}

function tokenizeLineWithMonarch(line: string): TokenResult[] {
  const provider = createLqlMonarchTokensProvider() as unknown as {
    keywords: string[];
    aggregates: string[];
    builtinFunctions: string[];
    operators: string[];
    canonicalFields: string[];
    tokenizer: {
      root: Array<unknown>;
      whitespace: Array<[RegExp, string]>;
    };
  };

  const keywordSet = new Set(provider.keywords.map((s) => s.toLowerCase()));
  const aggregateSet = new Set(provider.aggregates.map((s) => s.toLowerCase()));
  const functionSet = new Set(provider.builtinFunctions.map((s) => s.toLowerCase()));
  const operatorSet = new Set(provider.operators.map((s) => s.toLowerCase()));
  const fieldSet = new Set(provider.canonicalFields.map((s) => s.toLowerCase()));

  const rules: Array<[RegExp, string | { cases: Record<string, string> }]> = [];
  for (const rule of provider.tokenizer.root) {
    if (rule && typeof rule === "object" && "include" in rule && (rule as { include: string }).include === "@whitespace") {
      rules.push(...provider.tokenizer.whitespace);
    } else if (Array.isArray(rule)) {
      rules.push(rule as [RegExp, string | { cases: Record<string, string> }]);
    }
  }

  const tokens: TokenResult[] = [];
  let offset = 0;

  while (offset < line.length) {
    const slice = line.slice(offset);
    let matched = false;

    for (const [regex, action] of rules) {
      const anchored = new RegExp(`^(?:${regex.source})`, "i");
      const m = anchored.exec(slice);
      if (!m || m[0].length === 0) continue;

      const text = m[0];
      let token: string;
      if (typeof action === "string") {
        token = action;
      } else {
        const lower = text.toLowerCase();
        if (keywordSet.has(lower)) token = action.cases["@keywords"];
        else if (aggregateSet.has(lower)) token = action.cases["@aggregates"];
        else if (functionSet.has(lower)) token = action.cases["@builtinFunctions"];
        else if (operatorSet.has(lower)) token = action.cases["@operators"];
        else if (fieldSet.has(lower)) token = action.cases["@canonicalFields"];
        else token = action.cases["@default"];
      }

      if (token !== "white") {
        tokens.push({ text, token });
      }
      offset += text.length;
      matched = true;
      break;
    }

    if (!matched) {
      throw new Error(`Unmatched character at offset ${offset}: ${JSON.stringify(slice)}`);
    }
  }

  return tokens;
}

describe("LQL compiler manifest integrity", () => {
  it("exports all 25 scalar functions, 12 aggregates, 16 aliases, 80 canonical fields, # comments, and duration units", () => {
    expect(LQL_MANIFEST.schema_version).toBe("1");
    expect(LQL_MANIFEST.comments).toEqual({ line: "#", block: null });
    expect(LQL_MANIFEST.parameters.prefix).toBe("$");
    expect(LQL_MANIFEST.functions).toHaveLength(25);
    expect(LQL_MANIFEST.aggregates).toHaveLength(12);
    expect(LQL_MANIFEST.aliases).toHaveLength(16);
    expect(LQL_MANIFEST.canonical_fields).toHaveLength(80);
    expect(LQL_DURATION_UNITS).toContain("minutes");
    expect(LQL_DURATION_UNITS).toContain("seconds");
    expect(LQL_DURATION_UNITS).toContain("hours");
    expect(LQL_DURATION_UNITS).toContain("ms");
  });

  it("contains zero unsupported functions, operators, comments, hex, or float duration regexes in monaco-lql.ts", () => {
    const monacoSource = readFileSync(
      resolve(process.cwd(), "src/lib/lql/monaco-lql.ts"),
      "utf8"
    );

    for (const forbidden of [
      "lower",
      "upper",
      "concat",
      "like",
      "//",
      "/*",
      "0x",
    ]) {
      expect(monacoSource).not.toContain(forbidden);
    }
    expect(monacoSource).not.toMatch(/["']format["']/);
    expect(monacoSource).not.toMatch(/(?<!=)==(?!=)/);

    // Ensure no float duration regex exists
    expect(monacoSource).not.toMatch(/\\d\+\(\?:\\\.\\d\+\)\?\(\?:ms\|/);

    // Ensure exported arrays contain zero unsupported entries
    for (const badFn of ["lower", "upper", "concat", "format"]) {
      expect(LQL_FUNCTIONS).not.toContain(badFn);
    }
    expect(LQL_OPERATORS).not.toContain("like");

    // Ensure all 14 previously missing scalar functions are present
    for (const fn of [
      "tolower",
      "toupper",
      "substring",
      "replace",
      "split",
      "array_length",
      "typeof",
      "to_string",
      "to_int",
      "to_float",
      "isempty",
      "isnotempty",
      "log",
      "sqrt",
    ]) {
      expect(LQL_FUNCTIONS).toContain(fn);
    }

    // Ensure all 15 previously missing aliases (plus take) are present
    for (const alias of [
      "order",
      "take",
      "skip",
      "select",
      "time_series",
      "ascending",
      "descending",
      "none",
    ]) {
      expect(LQL_KEYWORDS).toContain(alias);
    }
    for (const alias of ["match", "contain", "starts_with", "ends_with"]) {
      expect(LQL_OPERATORS).toContain(alias);
    }
    for (const alias of ["average", "median", "quantile", "dcountif"]) {
      expect(LQL_AGGREGATES).toContain(alias);
    }
  });
});

describe("Monaco LQL tokenizer and language configuration", () => {
  it("tokenizes # comments, $parameters, =~, !~, &&, ||, long durations, and scalar functions", () => {
    expect(tokenizeLineWithMonarch("# comment")).toEqual([
      { text: "# comment", token: "comment" },
    ]);

    expect(tokenizeLineWithMonarch("$svc")).toEqual([
      { text: "$svc", token: "variable.parameter" },
    ]);

    expect(tokenizeLineWithMonarch('service =~ "api%"')).toEqual([
      { text: "service", token: "variable.name" },
      { text: "=~", token: "operator.comparison" },
      { text: '"api%"', token: "string" },
    ]);

    expect(tokenizeLineWithMonarch('service !~ "test"')).toEqual([
      { text: "service", token: "variable.name" },
      { text: "!~", token: "operator.comparison" },
      { text: '"test"', token: "string" },
    ]);

    expect(tokenizeLineWithMonarch("a && b || c")).toEqual([
      { text: "a", token: "identifier" },
      { text: "&&", token: "operator.logical" },
      { text: "b", token: "identifier" },
      { text: "||", token: "operator.logical" },
      { text: "c", token: "identifier" },
    ]);

    expect(tokenizeLineWithMonarch("5minutes")).toEqual([
      { text: "5minutes", token: "number.duration" },
    ]);

    expect(tokenizeLineWithMonarch("tolower(service)")).toEqual([
      { text: "tolower", token: "support.function" },
      { text: "(", token: "@brackets" },
      { text: "service", token: "variable.name" },
      { text: ")", token: "@brackets" },
    ]);

    expect(tokenizeLineWithMonarch("from events | limit 10")).toEqual([
      { text: "from", token: "keyword" },
      { text: "events", token: "identifier" },
      { text: "|", token: "delimiter.pipe" },
      { text: "limit", token: "keyword" },
      { text: "10", token: "number" },
    ]);
  });

  it("configures # line comments only and a dot- and parameter-aware wordPattern", () => {
    const config = createLqlLanguageConfiguration();
    expect(config.comments).toEqual({ lineComment: "#" });
    expect(config.wordPattern).toBeInstanceOf(RegExp);

    const wp = config.wordPattern!;
    expect("error.type".match(wp)?.[0]).toBe("error.type");
    expect("http.status_code".match(wp)?.[0]).toBe("http.status_code");
    expect("$svc".match(wp)?.[0]).toBe("$svc");
  });

  it("defines parameter token colors in both lozana-dark and lozana-light themes and retries on failure", async () => {
    vi.resetModules();
    const { registerLqlLanguage } = await import("@/lib/lql/monaco-lql");

    const definedThemes: Record<string, MonacoType.editor.IStandaloneThemeData> = {};
    const registerFn = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("transient init error");
      })
      .mockImplementation(() => {});

    const monaco = {
      languages: {
        register: registerFn,
        setMonarchTokensProvider: vi.fn(),
        setLanguageConfiguration: vi.fn(),
      },
      editor: {
        defineTheme: vi.fn((name: string, data: MonacoType.editor.IStandaloneThemeData) => {
          definedThemes[name] = data;
        }),
      },
    } as unknown as typeof MonacoType;

    expect(() => registerLqlLanguage(monaco)).toThrow("transient init error");

    registerLqlLanguage(monaco);
    registerLqlLanguage(monaco);

    expect(registerFn).toHaveBeenCalledTimes(2);
    expect(monaco.languages.setMonarchTokensProvider).toHaveBeenCalledTimes(1);
    expect(monaco.languages.setLanguageConfiguration).toHaveBeenCalledTimes(1);

    expect(
      definedThemes["lozana-dark"].rules.some((r) => r.token === "variable.parameter")
    ).toBe(true);
    expect(
      definedThemes["lozana-light"].rules.some((r) => r.token === "variable.parameter")
    ).toBe(true);
  });
});

describe("LQL completion and hover providers", () => {
  async function createRegisteredProviders() {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");

    let completionProvider: MonacoType.languages.CompletionItemProvider | null = null;
    let hoverProvider: MonacoType.languages.HoverProvider | null = null;

    class MockRange {
      constructor(
        public startLineNumber: number,
        public startColumn: number,
        public endLineNumber: number,
        public endColumn: number
      ) {}
    }

    const monaco = {
      Range: MockRange,
      languages: {
        CompletionItemKind: {
          Snippet: 1,
          Keyword: 2,
          Operator: 3,
          Function: 4,
          Field: 5,
          Property: 6,
        },
        CompletionItemInsertTextRule: {
          InsertAsSnippet: 4,
        },
        registerCompletionItemProvider: vi.fn((_lang, provider) => {
          completionProvider = provider;
          return { dispose: vi.fn() };
        }),
        registerHoverProvider: vi.fn((_lang, provider) => {
          hoverProvider = provider;
          return { dispose: vi.fn() };
        }),
      },
    } as unknown as typeof MonacoType;

    registerLqlCompletionProvider(monaco);
    return {
      completionProvider: completionProvider!,
      hoverProvider: hoverProvider!,
    };
  }

  function makeModel(line: string): MonacoType.editor.ITextModel {
    return {
      getLineContent: () => line,
      getWordUntilPosition: () => ({ word: "", startColumn: 1, endColumn: 1 }),
      getWordAtPosition: () => null,
    } as unknown as MonacoType.editor.ITextModel;
  }

  it("generates manifest-aligned function signatures and snippets", async () => {
    const { completionProvider } = await createRegisteredProviders();
    const result = await completionProvider.provideCompletionItems(
      makeModel("from events | where "),
      { lineNumber: 1, column: 21 } as MonacoType.Position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );

    const suggestions = result?.suggestions ?? [];
    const byLabel = new Map(suggestions.map((item) => [String(item.label), item]));

    for (const fn of LQL_MANIFEST.functions) {
      const item = byLabel.get(fn.name);
      expect(item, `missing completion for ${fn.name}`).toBeDefined();
      expect(item?.insertText).toBe(buildFunctionSnippet(fn));
      expect(item?.detail).toBe(formatFunctionSignature(fn));
    }

    expect(byLabel.get("now")?.insertText).toBe("now()");
    expect(byLabel.get("tolower")?.insertText).toBe("tolower(${1:str})");
    expect(byLabel.get("substring")?.insertText).toBe(
      "substring(${1:field}, ${2:0}, ${3:10})"
    );
    expect(byLabel.get("lower")).toBeUndefined();
    expect(byLabel.get("upper")).toBeUndefined();
    expect(byLabel.get("concat")).toBeUndefined();
    expect(byLabel.get("format")).toBeUndefined();
    expect(byLabel.get("like")).toBeUndefined();
  });

  it("highlights full dotted field boundaries and shows verified loza-v1.json metadata on hover", async () => {
    const { hoverProvider } = await createRegisteredProviders();

    const errorLine = 'where error.type = "timeout"';
    const errorHover = await hoverProvider.provideHover(
      makeModel(errorLine),
      { lineNumber: 1, column: 14 } as MonacoType.Position,
      {} as MonacoType.CancellationToken
    );

    expect(errorHover).not.toBeNull();
    expect(errorHover?.range).toEqual({
      startLineNumber: 1,
      startColumn: 7,
      endLineNumber: 1,
      endColumn: 17,
    });
    const errorText = errorHover!.contents.map((c) => c.value).join("\n");
    expect(errorText).toContain("error.type");
    expect(errorText).toContain("`string`");
    expect(errorText).toContain("`raw`");
    expect(errorText).not.toContain("Standard indexed attribute");

    const httpLine = "where http.status_code >= 500";
    const httpHover = await hoverProvider.provideHover(
      makeModel(httpLine),
      { lineNumber: 1, column: 12 } as MonacoType.Position,
      {} as MonacoType.CancellationToken
    );

    expect(httpHover).not.toBeNull();
    expect(httpHover?.range).toEqual({
      startLineNumber: 1,
      startColumn: 7,
      endLineNumber: 1,
      endColumn: 23,
    });
    const httpText = httpHover!.contents.map((c) => c.value).join("\n");
    expect(httpText).toContain("http.status_code");
    expect(httpText).toContain("`int`");
    expect(httpText).toContain("`projection`");
  });

  it("returns hover documentation for all 25 scalar functions, 12 aggregates, keywords, operators, and 16 aliases", async () => {
    const { hoverProvider } = await createRegisteredProviders();

    for (const fn of LQL_MANIFEST.functions) {
      const hover = await hoverProvider.provideHover(
        makeModel(`${fn.name}()`),
        { lineNumber: 1, column: 2 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover for function ${fn.name}`).not.toBeNull();
      const text = hover!.contents.map((c) => c.value).join("\n");
      expect(text).toContain(fn.name);
      expect(text).toContain("Arity:");
    }

    for (const agg of LQL_MANIFEST.aggregates) {
      const hover = await hoverProvider.provideHover(
        makeModel(`${agg}()`),
        { lineNumber: 1, column: 2 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover for aggregate ${agg}`).not.toBeNull();
      const text = hover!.contents.map((c) => c.value).join("\n");
      expect(text).toContain(agg);
      expect(text).toContain("Arity:");
    }

    for (const kw of LQL_MANIFEST.keywords) {
      const hover = await hoverProvider.provideHover(
        makeModel(kw),
        { lineNumber: 1, column: 1 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover for keyword ${kw}`).not.toBeNull();
    }

    for (const op of LQL_MANIFEST.operators.infix) {
      const hover = await hoverProvider.provideHover(
        makeModel(op),
        { lineNumber: 1, column: 1 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover for operator ${op}`).not.toBeNull();
    }

    for (const entry of LQL_MANIFEST.aliases) {
      const hover = await hoverProvider.provideHover(
        makeModel(entry.alias),
        { lineNumber: 1, column: 1 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover for alias ${entry.alias}`).not.toBeNull();
      const text = hover!.contents.map((c) => c.value).join("\n");
      expect(text).toContain(entry.alias);
      expect(text).toContain(entry.canonical);
    }

    expect(LQL_CANONICAL_FIELDS).toHaveLength(80);
    expect(LQL_LANGUAGE_ID).toBe("lql");
  });
});
