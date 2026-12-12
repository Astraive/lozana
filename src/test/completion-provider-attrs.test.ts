import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import { extractCustomAttributes } from "@/lib/lql/completion-provider";

describe("Dynamic attrs.* extraction and completion provider", () => {
  it("extracts valid LQL identifiers from event attrs and rejects unsafe keys", () => {
    const events = [
      {
        event_id: "e1",
        attrs: {
          tenant_tier: "enterprise",
          region: "us-east-1",
          "checkout.flow": "v2",
          "bad|pipe": "inject",
          "has space": "nope",
          "quote\"key": "nope",
          "123_starts_digit": "ok_after_attrs_dot",
        },
      },
      {
        event_id: "e2",
        attrs: {
          region: "eu-west-1",
          checkout_flow: "express",
        },
      },
    ];

    const attrs = extractCustomAttributes(events);
    expect(attrs).toEqual([
      "attrs.123_starts_digit",
      "attrs.checkout.flow",
      "attrs.checkout_flow",
      "attrs.region",
      "attrs.tenant_tier",
    ]);
    expect(attrs).not.toContain("attrs.bad|pipe");
    expect(attrs).not.toContain("attrs.has space");
    expect(attrs).not.toContain('attrs.quote"key');
  });

  it("provides dynamic attrs.* suggestions when typing attrs. and updates getter dynamically", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");

    let registeredProvider: MonacoType.languages.CompletionItemProvider | null = null;
    const monaco = {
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
        registerCompletionItemProvider: vi.fn((_lang, provider) => {
          registeredProvider = provider;
          return { dispose: vi.fn() };
        }),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
    } as unknown as typeof MonacoType;

    let currentAttrs = ["attrs.tenant_tier", "attrs.region", "attrs.bad|pipe"];
    registerLqlCompletionProvider(monaco, () => currentAttrs);

    expect(registeredProvider).not.toBeNull();
    const line = 'from events | where attrs.';
    const model = {
      getWordUntilPosition: () => ({ word: "", startColumn: line.length + 1, endColumn: line.length + 1 }),
      getLineContent: () => line,
    } as unknown as MonacoType.editor.ITextModel;
    const position = { lineNumber: 1, column: line.length + 1 } as MonacoType.Position;

    const firstResult = registeredProvider!.provideCompletionItems(
      model,
      position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    ) as MonacoType.languages.CompletionList;

    const labels = firstResult.suggestions.map((s) => s.label);
    expect(labels).toEqual(["attrs.tenant_tier", "attrs.region"]);
    // Replacement range should cover `attrs.` so accepting does not double-prefix
    expect(firstResult.suggestions[0].range).toEqual({
      startLineNumber: 1,
      endLineNumber: 1,
      startColumn: line.indexOf("attrs.") + 1,
      endColumn: line.length + 1,
    });

    // Simulate switching to another tab with different attributes and re-registering getter
    currentAttrs = ["attrs.payment_provider"];
    registerLqlCompletionProvider(monaco, () => currentAttrs);

    const secondResult = registeredProvider!.provideCompletionItems(
      model,
      position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    ) as MonacoType.languages.CompletionList;

    expect(secondResult.suggestions.map((s) => s.label)).toEqual(["attrs.payment_provider"]);
  });
});
