import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import {
  analyzeLqlCompletionContext,
  mergeCustomAttributes,
} from "@/lib/lql/completion-context";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";

function createMockMonaco() {
  let capturedProvider: MonacoType.languages.CompletionItemProvider | null = null;
  let capturedLangConfig: MonacoType.languages.LanguageConfiguration | null = null;

  const monaco = {
    languages: {
      register: vi.fn(),
      setMonarchTokensProvider: vi.fn(),
      setLanguageConfiguration: vi.fn((_id: string, config: MonacoType.languages.LanguageConfiguration) => {
        capturedLangConfig = config;
      }),
      registerCompletionItemProvider: vi.fn((_id: string, provider: MonacoType.languages.CompletionItemProvider) => {
        capturedProvider = provider;
        return { dispose: vi.fn() };
      }),
      registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      registerDocumentFormattingEditProvider: vi.fn(() => ({ dispose: vi.fn() })),
      CompletionItemKind: {
        Snippet: 27,
        Keyword: 17,
        Operator: 11,
        Function: 1,
        Field: 3,
        Property: 9,
        Class: 5,
      },
      CompletionItemInsertTextRule: {
        InsertAsSnippet: 4,
      },
    },
    editor: {
      defineTheme: vi.fn(),
    },
  } as unknown as typeof MonacoType;

  return {
    monaco,
    getProvider: () => capturedProvider,
    getLangConfig: () => capturedLangConfig,
  };
}

function createMockModel(text: string) {
  const lines = text.split("\n");
  const lineNumber = lines.length;
  const column = lines[lines.length - 1].length + 1;

  const model = {
    getValueInRange: () => text,
    getLineContent: (ln: number) => lines[ln - 1] ?? "",
    // Simulate Monaco's default word splitting (splitting on `.`) to prove
    // our dotted replacement range still covers the entire dotted token.
    getWordUntilPosition: () => {
      const line = lines[lineNumber - 1];
      const match = line.match(/([a-zA-Z0-9_]*)$/);
      const word = match ? match[1] : "";
      return {
        word,
        startColumn: column - word.length,
        endColumn: column,
      };
    },
  } as unknown as MonacoType.editor.ITextModel;

  const position = { lineNumber, column } as MonacoType.Position;
  return { model, position };
}

function applyCompletion(text: string, item: MonacoType.languages.CompletionItem): string {
  const range = item.range as MonacoType.IRange;
  const lines = text.split("\n");
  const line = lines[range.startLineNumber - 1];
  const updated =
    line.slice(0, range.startColumn - 1) +
    item.insertText +
    line.slice(range.endColumn - 1);
  lines[range.startLineNumber - 1] = updated;
  return lines.join("\n");
}

describe("analyzeLqlCompletionContext", () => {
  it("classifies query start, from source, and stage keywords", () => {
    expect(analyzeLqlCompletionContext("").kind).toBe("query_start");
    expect(analyzeLqlCompletionContext("fr").kind).toBe("query_start");
    expect(analyzeLqlCompletionContext("from ").kind).toBe("from_source");
    expect(analyzeLqlCompletionContext("from ev").kind).toBe("from_source");
    expect(analyzeLqlCompletionContext("from events | ").kind).toBe("stage_keyword");
    expect(analyzeLqlCompletionContext("from events | wh").kind).toBe("stage_keyword");
  });

  it("classifies where, summarize, sort, take, and attrs. contexts", () => {
    expect(analyzeLqlCompletionContext("from events | where ").kind).toBe("where");
    expect(analyzeLqlCompletionContext("from events | where http.")).toEqual({
      kind: "where",
      prefix: "http.",
    });
    expect(analyzeLqlCompletionContext("from events | where http.status_code >= 500 and attrs.")).toEqual({
      kind: "attrs_prefix",
      prefix: "attrs.",
    });
    expect(analyzeLqlCompletionContext("from events | summarize ").kind).toBe("summarize_agg");
    expect(analyzeLqlCompletionContext("from events | summarize p95(").kind).toBe("summarize_agg_arg");
    expect(analyzeLqlCompletionContext("from events | summarize count() by ").kind).toBe("summarize_by");
    expect(analyzeLqlCompletionContext("from events | sort ").kind).toBe("sort");
    expect(analyzeLqlCompletionContext("from events | take ").kind).toBe("take_limit");
  });

  it("suppresses completions inside strings and comments", () => {
    expect(analyzeLqlCompletionContext("from events | where level = 'error | ").kind).toBe("none");
    expect(analyzeLqlCompletionContext('from events | where message = "attrs.').kind).toBe("none");
    expect(analyzeLqlCompletionContext("from events | # where attrs.").kind).toBe("none");
    expect(analyzeLqlCompletionContext("from events | // where attrs.").kind).toBe("none");
    expect(analyzeLqlCompletionContext("from events | /* comment attrs.").kind).toBe("none");
    // Closed block comment followed by real stage should still analyze
    expect(analyzeLqlCompletionContext("from events /* ok */ | ").kind).toBe("stage_keyword");
  });
});

describe("completion ownership", () => {
  it("does not let earlier cleanup remove a newer registration of the same accessor", async () => {
    const { getModelCustomAttributes, registerModelCustomAttributes } = await import(
      "@/lib/lql/completion-scope"
    );
    const { model } = createMockModel("from events | where attrs.");
    const accessor = () => ["attrs.synthetic_owner"];
    const prior = registerModelCustomAttributes(model, accessor);
    const current = registerModelCustomAttributes(model, accessor);

    prior.dispose();
    expect(getModelCustomAttributes(model)).toEqual(["attrs.synthetic_owner"]);
    current.dispose();
    expect(getModelCustomAttributes(model)).toBeNull();
  });
});

describe("mergeCustomAttributes", () => {
  it("merges schema and live row attrs, normalizes prefix, and filters invalid identifiers", () => {
    const merged = mergeCustomAttributes(
      ["tenant_tier", "attrs.checkout_flow", "bad key", "pipe|inject"],
      [
        {
          attrs: {
            region_zone: "us-east-1a",
            retry_attempt: 2,
            "invalid space": "x",
            nested: { tier: "gold" },
          },
        },
        {
          "attrs.payment_provider": "stripe",
        },
      ],
    );

    expect(merged).toEqual([
      "attrs.checkout_flow",
      "attrs.nested.tier",
      "attrs.payment_provider",
      "attrs.region_zone",
      "attrs.retry_attempt",
      "attrs.tenant_tier",
    ]);
  });
});

describe("Stage-aware LQL Monaco completion provider", () => {
  it("configures dotted wordPattern in registerLqlLanguage", async () => {
    vi.resetModules();
    const { registerLqlLanguage } = await import("@/lib/lql/monaco-lql");
    const { monaco, getLangConfig } = createMockMonaco();

    registerLqlLanguage(monaco);

    const config = getLangConfig();
    expect(config?.wordPattern).toEqual(/\$?[a-zA-Z_][a-zA-Z0-9_.]*/);
  });

  it("shows only stage keywords and snippets after pipe, not fields or infix operators", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const { monaco, getProvider } = createMockMonaco();

    registerLqlCompletionProvider(monaco, () => ["attrs.tenant_tier"]);
    const provider = getProvider()!;
    expect(provider.triggerCharacters).toEqual([".", "|"]);

    const { model, position } = createMockModel("from events | ");
    const result = await provider.provideCompletionItems(model, position, {} as never, {} as never);
    const labels = result!.suggestions.map((s) => String(s.label));

    expect(labels).toContain("where");
    expect(labels).toContain("summarize");
    expect(labels).toContain("sort");
    expect(labels).toContain("summarize count by bin");
    expect(labels).not.toContain("http.status_code");
    expect(labels).not.toContain("service");
    expect(labels).not.toContain("contains");
    expect(labels).not.toContain("attrs.tenant_tier");
  });

  it("replaces full dotted token cleanly when accepting http.status_code after http.", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const { monaco, getProvider } = createMockMonaco();

    registerLqlCompletionProvider(monaco, () => ["attrs.tenant_tier"]);
    const provider = getProvider()!;

    const query = "from events | where http.";
    const { model, position } = createMockModel(query);
    const result = await provider.provideCompletionItems(model, position, {} as never, {} as never);
    const item = result!.suggestions.find((s) => s.label === "http.status_code");

    expect(item).toBeDefined();
    expect(applyCompletion(query, item!)).toBe("from events | where http.status_code");
  });

  it("isolates discovered attrs.* to the owning editor model and disposes when scope changes", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider, attachLqlCustomAttributes } = await import(
      "@/lib/lql/completion-provider"
    );
    const { monaco, getProvider } = createMockMonaco();

    registerLqlCompletionProvider(monaco);
    const provider = getProvider()!;

    const query = "from events | where http.status_code >= 500 and attrs.";
    const { model: modelA, position } = createMockModel(query);
    const { model: modelB } = createMockModel(query);
    const { model: modelUnscoped } = createMockModel(query);

    let activeModelA: MonacoType.editor.ITextModel | null = modelA;
    const modelListenersA = new Set<() => void>();
    const disposeListenersA = new Set<() => void>();
    const editorA = {
      getModel: () => activeModelA,
      onDidChangeModel: vi.fn((cb: () => void) => {
        modelListenersA.add(cb);
        return { dispose: vi.fn(() => { modelListenersA.delete(cb); }) };
      }),
      onDidDispose: vi.fn((cb: () => void) => {
        disposeListenersA.add(cb);
        return { dispose: vi.fn(() => { disposeListenersA.delete(cb); }) };
      }),
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    const editorB = {
      getModel: () => modelB,
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    const scopeA = attachLqlCustomAttributes(editorA, () => ["attrs.tenant_tier"]);
    const scopeB = attachLqlCustomAttributes(editorB, () => ["attrs.billing_region"]);

    const firstA = await provider.provideCompletionItems(modelA, position, {} as never, {} as never);
    expect(firstA!.suggestions.map((s) => s.label)).toEqual(["attrs.tenant_tier"]);
    expect(firstA!.suggestions[0].detail).toBe("Dynamic Event Attribute");
    expect(applyCompletion(query, firstA!.suggestions[0])).toBe(
      "from events | where http.status_code >= 500 and attrs.tenant_tier",
    );

    // Editor B sees only its own attributes, and an unscoped editor sees none.
    const firstB = await provider.provideCompletionItems(modelB, position, {} as never, {} as never);
    expect(firstB!.suggestions.map((s) => s.label)).toEqual(["attrs.billing_region"]);

    const unscoped = await provider.provideCompletionItems(modelUnscoped, position, {} as never, {} as never);
    expect(unscoped!.suggestions).toHaveLength(0);

    // Swapping editor A's model disposes modelA's scope and binds the new model.
    const { model: modelA2 } = createMockModel(query);
    activeModelA = modelA2;
    for (const cb of modelListenersA) cb();

    const oldModelAfterSwap = await provider.provideCompletionItems(modelA, position, {} as never, {} as never);
    expect(oldModelAfterSwap!.suggestions).toHaveLength(0);

    const newModelAfterSwap = await provider.provideCompletionItems(modelA2, position, {} as never, {} as never);
    expect(newModelAfterSwap!.suggestions.map((s) => s.label)).toEqual(["attrs.tenant_tier"]);

    // Replacing scopeA with a new scope (e.g. connection change) updates modelA2 cleanly
    // and disposing the old scope does not clobber the new scope.
    const scopeAUpdated = attachLqlCustomAttributes(editorA, () => [
      "attrs.checkout_flow",
      "attrs.payment_provider",
    ]);
    scopeA.dispose();

    const start = performance.now();
    const secondA2 = await provider.provideCompletionItems(modelA2, position, {} as never, {} as never);
    const elapsedMs = performance.now() - start;

    expect(secondA2!.suggestions.map((s) => s.label)).toEqual([
      "attrs.checkout_flow",
      "attrs.payment_provider",
    ]);
    expect(elapsedMs).toBeLessThan(16);

    // Disposing editor A clears modelA2's suggestions while leaving editor B intact.
    for (const cb of Array.from(disposeListenersA)) cb();
    const disposedA2 = await provider.provideCompletionItems(modelA2, position, {} as never, {} as never);
    expect(disposedA2!.suggestions).toHaveLength(0);

    const stillB = await provider.provideCompletionItems(modelB, position, {} as never, {} as never);
    expect(stillB!.suggestions.map((s) => s.label)).toEqual(["attrs.billing_region"]);

    scopeAUpdated.dispose();
    scopeB.dispose();
    const disposedB = await provider.provideCompletionItems(modelB, position, {} as never, {} as never);
    expect(disposedB!.suggestions).toHaveLength(0);
  });

  it("returns zero suggestions inside strings and comments", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const { monaco, getProvider } = createMockMonaco();

    registerLqlCompletionProvider(monaco, () => ["attrs.tenant_tier"]);
    const provider = getProvider()!;

    for (const q of [
      'from events | where message = "attrs.',
      "from events | // attrs.",
      "from events | /* where ",
    ]) {
      const { model, position } = createMockModel(q);
      const result = await provider.provideCompletionItems(model, position, {} as never, {} as never);
      expect(result!.suggestions).toHaveLength(0);
    }
  });
});

describe("VisualQueryBuilder custom attributes", () => {
  it("lists discovered attrs.* in Filter, Aggregate, and Group By selectors", () => {
    const html = renderToStaticMarkup(
      <VisualQueryBuilder
        initialQuery={'from events | where service = "api" | summarize p95(duration_ms) by service'}
        availableCustomAttributes={["attrs.tenant_tier", "attrs.retry_attempt"]}
        onApply={() => {}}
      />,
    );

    // All three dropdowns (Filter, Aggregate field, Group By) should include the custom attributes.
    const tenantMatches = html.match(/value="attrs\.tenant_tier"/g) ?? [];
    const retryMatches = html.match(/value="attrs\.retry_attempt"/g) ?? [];
    expect(tenantMatches.length).toBeGreaterThanOrEqual(3);
    expect(retryMatches.length).toBeGreaterThanOrEqual(3);
  });
});
