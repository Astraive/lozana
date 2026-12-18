import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import { LQL_CATALOG } from "@/lib/lql/wasm-client";

function createMockMonaco() {
  let completionProvider: MonacoType.languages.CompletionItemProvider | null = null;
  let hoverProvider: MonacoType.languages.HoverProvider | null = null;

  const monaco = {
    Range: class {
      constructor(
        public startLineNumber: number,
        public startColumn: number,
        public endLineNumber: number,
        public endColumn: number
      ) {}
    },
    languages: {
      CompletionItemKind: {
        Snippet: 27,
        Keyword: 17,
        Operator: 11,
        Function: 1,
        Field: 3,
        Property: 9,
      },
      CompletionItemInsertTextRule: {
        InsertAsSnippet: 4,
      },
      registerCompletionItemProvider: vi.fn((_lang: string, provider: MonacoType.languages.CompletionItemProvider) => {
        completionProvider = provider;
        return { dispose: vi.fn() };
      }),
      registerHoverProvider: vi.fn((_lang: string, provider: MonacoType.languages.HoverProvider) => {
        hoverProvider = provider;
        return { dispose: vi.fn() };
      }),
    },
  } as unknown as typeof MonacoType;

  return {
    monaco,
    getCompletionProvider: () => completionProvider!,
    getHoverProvider: () => hoverProvider!,
  };
}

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

  it("suggests and documents all 25 built-in scalar functions from LQL catalog and =~ / !~ operators while omitting unsupported tokens", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const { monaco, getCompletionProvider, getHoverProvider } = createMockMonaco();

    registerLqlCompletionProvider(monaco);

    const query = "from events | where ";
    const model = {
      getValueInRange: () => query,
      getLineContent: () => query,
      getWordUntilPosition: () => ({ word: "", startColumn: query.length + 1, endColumn: query.length + 1 }),
      getWordAtPosition: () => ({ word: "", startColumn: query.length + 1, endColumn: query.length + 1 }),
    } as unknown as MonacoType.editor.ITextModel;
    const position = { lineNumber: 1, column: query.length + 1 } as MonacoType.Position;

    const result = await getCompletionProvider().provideCompletionItems(
      model,
      position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );

    const suggestions = result?.suggestions ?? [];
    const labels = suggestions.map((s) => String(s.label));
    const byLabel = new Map(suggestions.map((item) => [String(item.label), item]));

    expect(labels).toContain("=~");
    expect(labels).toContain("!~");
    expect(byLabel.get("=~")?.kind).toBe(monaco.languages.CompletionItemKind.Operator);
    expect(byLabel.get("!~")?.kind).toBe(monaco.languages.CompletionItemKind.Operator);

    expect(LQL_CATALOG.functions).toHaveLength(25);
    for (const fn of LQL_CATALOG.functions) {
      const item = byLabel.get(fn.name);
      expect(item, `missing completion for ${fn.name}`).toBeDefined();
      expect(item?.kind).toBe(monaco.languages.CompletionItemKind.Function);
      expect(item?.detail).toContain(fn.name);
      expect(item?.documentation).toBeTruthy();

      const hoverModel = {
        getWordAtPosition: () => ({ word: fn.name, startColumn: 1, endColumn: fn.name.length + 1 }),
      } as unknown as MonacoType.editor.ITextModel;
      const hover = await getHoverProvider().provideHover(
        hoverModel,
        { lineNumber: 1, column: 1 } as MonacoType.Position,
        {} as MonacoType.CancellationToken
      );
      expect(hover, `missing hover doc for ${fn.name}`).not.toBeNull();
      expect(hover?.contents.length).toBeGreaterThanOrEqual(2);
    }

    expect(byLabel.get("now")?.insertText).toBe("now()");

    for (const unsupported of ["lower", "upper", "concat", "format", "like"]) {
      expect(labels).not.toContain(unsupported);
    }
  });
});
