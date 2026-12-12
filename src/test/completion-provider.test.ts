import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";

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
});
