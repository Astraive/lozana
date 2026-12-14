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

    const query = "from events | where ";
    const model = {
      getValueInRange: () => query,
      getLineContent: () => query,
      getWordUntilPosition: () => ({ startColumn: query.length + 1, endColumn: query.length + 1 }),
    } as unknown as MonacoType.editor.ITextModel;
    const position = { lineNumber: 1, column: query.length + 1 } as MonacoType.Position;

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
});
