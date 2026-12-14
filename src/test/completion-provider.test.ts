import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";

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

describe("LQL completion provider registration", () => {
  // Re-import after resetting modules so the provider's module-scoped registration flag starts clean.
  it("retries after registration fails and registers both providers", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const failedRegistration = vi.fn(() => {
      throw new Error("not initialized");
    });
    const completionRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    const hoverRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    const monaco = {
      languages: {
        registerCompletionItemProvider: failedRegistration,
      },
    } as unknown as typeof MonacoType;

    expect(() => registerLqlCompletionProvider(monaco)).toThrow("not initialized");

    monaco.languages.registerCompletionItemProvider = completionRegistration;
    monaco.languages.registerHoverProvider = hoverRegistration;
    registerLqlCompletionProvider(monaco);

    expect(completionRegistration).toHaveBeenCalledOnce();
    expect(hoverRegistration).toHaveBeenCalledOnce();
  });

  it("suggests cached attrs.* keys with proper range replacement when typing attrs.", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");

    let registeredProvider: MonacoType.languages.CompletionItemProvider | undefined;
    const monaco = {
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
        registerCompletionItemProvider: vi.fn(
          (_lang: string, provider: MonacoType.languages.CompletionItemProvider) => {
            registeredProvider = provider;
            return { dispose: vi.fn() };
          }
        ),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
    } as unknown as typeof MonacoType;

    // Register initially without custom attrs, then update getter on subsequent mount
    registerLqlCompletionProvider(monaco);
    let attrs = ["attrs.region", "attrs.bad|key"];
    registerLqlCompletionProvider(monaco, () => attrs);

    expect(registeredProvider?.triggerCharacters).toContain(".");

    const line = "from events | where attrs.";
    const model = {
      getWordUntilPosition: () => ({ word: "", startColumn: line.length + 1, endColumn: line.length + 1 }),
      getValueInRange: () => line,
    } as unknown as MonacoType.editor.ITextModel;

    const result = await registeredProvider!.provideCompletionItems(
      model,
      { lineNumber: 1, column: line.length + 1 } as MonacoType.Position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );

    const propSuggestions = (result?.suggestions ?? []).filter(
      (item) => item.kind === monaco.languages.CompletionItemKind.Property
    );
    expect(propSuggestions).toHaveLength(1);
    expect(propSuggestions[0]).toMatchObject({
      label: "attrs.region",
      insertText: "attrs.region",
      range: {
        startLineNumber: 1,
        endLineNumber: 1,
        startColumn: line.indexOf("attrs.") + 1,
        endColumn: line.length + 1,
      },
    });

    // Updating the underlying cache reflects immediately on next completion call
    attrs = ["attrs.region", "attrs.cluster"];
    const nextResult = await registeredProvider!.provideCompletionItems(
      model,
      { lineNumber: 1, column: line.length + 1 } as MonacoType.Position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );
    const nextProps = (nextResult?.suggestions ?? [])
      .filter((item) => item.kind === monaco.languages.CompletionItemKind.Property)
      .map((item) => item.label);
    expect(nextProps).toEqual(["attrs.region", "attrs.cluster"]);
  });

  it("suggests all 25 LQL functions and =~ / !~ operators while omitting unsupported tokens", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");

    let completionProvider: MonacoType.languages.CompletionItemProvider | undefined;
    let hoverProvider: MonacoType.languages.HoverProvider | undefined;

    class MockRange {
      constructor(
        public startLineNumber: number,
        public startColumn: number,
        public endLineNumber: number,
        public endColumn: number,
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
        registerCompletionItemProvider: vi.fn(
          (_id: string, provider: MonacoType.languages.CompletionItemProvider) => {
            completionProvider = provider;
            return { dispose: vi.fn() };
          },
        ),
        registerHoverProvider: vi.fn(
          (_id: string, provider: MonacoType.languages.HoverProvider) => {
            hoverProvider = provider;
            return { dispose: vi.fn() };
          },
        ),
      },
    } as unknown as typeof MonacoType;

    registerLqlCompletionProvider(monaco);

    const model = {
      getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
    } as unknown as MonacoType.editor.ITextModel;
    const position = { lineNumber: 1, column: 1 } as MonacoType.Position;

    const result = await completionProvider!.provideCompletionItems(
      model,
      position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken,
    );
    const suggestions = result?.suggestions ?? [];
    const labels = suggestions.map((item) => item.label);

    expect(labels).toContain("=~");
    expect(labels).toContain("!~");
    expect(labels).not.toContain("like");
    expect(labels).not.toContain("lower");
    expect(labels).not.toContain("upper");
    expect(labels).not.toContain("concat");
    expect(labels).not.toContain("format");

    const byLabel = new Map(suggestions.map((item) => [item.label, item]));
    expect(byLabel.get("=~")?.kind).toBe(monaco.languages.CompletionItemKind.Operator);
    expect(byLabel.get("!~")?.kind).toBe(monaco.languages.CompletionItemKind.Operator);

    for (const fn of COMPILER_FUNCTIONS) {
      const item = byLabel.get(fn);
      expect(item, `missing completion for ${fn}`).toBeDefined();
      expect(item?.kind).toBe(monaco.languages.CompletionItemKind.Function);
      expect(item?.documentation).toBeTruthy();

      const hoverModel = {
        getWordAtPosition: () => ({ word: fn, startColumn: 1, endColumn: fn.length + 1 }),
      } as unknown as MonacoType.editor.ITextModel;
      const hover = await hoverProvider!.provideHover(
        hoverModel,
        position,
        {} as MonacoType.CancellationToken,
      );
      expect(hover, `missing hover docs for ${fn}`).not.toBeNull();
    }

    expect(byLabel.get("now")?.insertText).toBe("now()");
    expect(byLabel.get("bin")?.insertText).toBe("bin(${1:timestamp}, ${2:5m})");
    expect(byLabel.get("if")?.insertText).toBe("if(${1:condition}, ${2:then_expr}, ${3:else_expr})");
    expect(byLabel.get("substring")?.insertText).toBe("substring(${1:field}, ${2:0}, ${3:10})");
    expect(byLabel.get("replace")?.insertText).toBe('replace(${1:field}, ${2:"old"}, ${3:"new"})');
    expect(byLabel.get("split")?.insertText).toBe('split(${1:field}, ${2:","})');
  });

  it("filters completions by cursor stage context and injects dynamic attrs.* fields", async () => {
    vi.resetModules();
    const {
      detectLqlCompletionContext,
      registerLqlCompletionProvider,
      registerLqlModelCustomAttributes,
      unregisterLqlModelCustomAttributes,
    } = await import("@/lib/lql/completion-provider");

    expect(detectLqlCompletionContext("from events | ")).toBe("stage");
    expect(detectLqlCompletionContext("from events | wh")).toBe("stage");
    expect(detectLqlCompletionContext("from events | where ")).toBe("field");
    expect(detectLqlCompletionContext("from events | where service ")).toBe("operator");
    expect(detectLqlCompletionContext("from events | where service = ")).toBe("value");
    expect(detectLqlCompletionContext('from events | where service = "api" ')).toBe("logical");
    expect(detectLqlCompletionContext("from events | summarize ")).toBe("aggregate");
    expect(detectLqlCompletionContext("from events | summarize count() by ")).toBe("field");
    expect(detectLqlCompletionContext("from events | sort ")).toBe("field");
    expect(detectLqlCompletionContext("from events | sort timestamp ")).toBe("sort_direction");

    let completionProvider: MonacoType.languages.CompletionItemProvider | undefined;
    const monaco = {
      languages: {
        CompletionItemKind: {
          Snippet: 1,
          Keyword: 2,
          Operator: 3,
          Function: 4,
          Field: 5,
          Property: 6,
        },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider: vi.fn(
          (_id: string, provider: MonacoType.languages.CompletionItemProvider) => {
            completionProvider = provider;
            return { dispose: vi.fn() };
          },
        ),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
    } as unknown as typeof MonacoType;

    registerLqlCompletionProvider(monaco);
    registerLqlModelCustomAttributes("inmemory://model/1", () => [
      "attrs.checkout_region",
      "tenant_id",
    ]);

    const completeAt = async (text: string) => {
      const model = {
        uri: { toString: () => "inmemory://model/1" },
        getWordUntilPosition: () => ({ startColumn: text.length + 1, endColumn: text.length + 1 }),
        getValueInRange: () => text,
      } as unknown as MonacoType.editor.ITextModel;
      const position = { lineNumber: 1, column: text.length + 1 } as MonacoType.Position;
      const res = await completionProvider!.provideCompletionItems(
        model,
        position,
        {} as MonacoType.languages.CompletionContext,
        {} as MonacoType.CancellationToken,
      );
      return (res?.suggestions ?? []).map((item) => String(item.label));
    };

    // After pipe: only stage keywords and snippets
    const pipeLabels = await completeAt("from events | ");
    expect(pipeLabels).toContain("where");
    expect(pipeLabels).toContain("summarize");
    expect(pipeLabels).toContain("sort");
    expect(pipeLabels).toContain("extend");
    expect(pipeLabels).not.toContain("service");
    expect(pipeLabels).not.toContain("attrs.checkout_region");
    expect(pipeLabels).not.toContain("contains");
    expect(pipeLabels).not.toContain("p95");

    // After where: canonical fields + discovered attrs.*
    const whereLabels = await completeAt("from events | where ");
    expect(whereLabels).toContain("service");
    expect(whereLabels).toContain("duration_ms");
    expect(whereLabels).toContain("attrs.checkout_region");
    expect(whereLabels).toContain("attrs.tenant_id");
    expect(whereLabels).not.toContain("summarize");
    expect(whereLabels).not.toContain("contains");

    // After field name in where: operators
    const opLabels = await completeAt("from events | where service ");
    expect(opLabels).toContain("=");
    expect(opLabels).toContain("=~");
    expect(opLabels).toContain("contains");
    expect(opLabels).toContain("in");
    expect(opLabels).not.toContain("service");
    expect(opLabels).not.toContain("summarize");

    // After summarize: aggregates
    const aggLabels = await completeAt("from events | summarize ");
    expect(aggLabels).toContain("count");
    expect(aggLabels).toContain("p95");
    expect(aggLabels).not.toContain("service");
    expect(aggLabels).not.toContain("where");

    // After summarize ... by: fields + attrs.*
    const byLabels = await completeAt("from events | summarize count() by ");
    expect(byLabels).toContain("service");
    expect(byLabels).toContain("attrs.checkout_region");
    expect(byLabels).not.toContain("summarize");

    unregisterLqlModelCustomAttributes("inmemory://model/1");
  });
});
