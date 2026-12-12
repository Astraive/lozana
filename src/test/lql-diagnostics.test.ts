import { describe, it, expect, vi, afterEach } from "vitest";
import type * as MonacoType from "monaco-editor";
import {
  LQL_MARKER_OWNER,
  diagnosticToMonacoRange,
  diagnosticsToMonacoMarkers,
  extractCustomAttributes,
  mergeDiagnostics,
  utf8ByteOffsetToMonacoPosition,
} from "@/lib/lql/diagnostics";
import {
  loadLqlWasmValidator,
  parseWasmDiagnostics,
  setLqlWasmValidatorForTests,
  validateLqlWithWasm,
} from "@/lib/lql/wasm-validator";

function utf8ByteIndex(source: string, needle: string): { start: number; end: number } {
  const encoder = new TextEncoder();
  const charIndex = source.indexOf(needle);
  if (charIndex < 0) throw new Error(`needle not found: ${needle}`);
  const start = encoder.encode(source.slice(0, charIndex)).length;
  const end = start + encoder.encode(needle).length;
  return { start, end };
}

describe("UTF-8 byte span to Monaco UTF-16 position conversion", () => {
  it("maps ASCII multi-line offsets to 1-based line and column", () => {
    const query = 'from events\n| where service = "api" | summarize count() by servce';
    const span = utf8ByteIndex(query, "servce");

    const range = diagnosticToMonacoRange(query, {
      code: "LQL102",
      severity: "error",
      message: "unknown field 'servce'",
      primary_span: span,
    });

    const line2Prefix = '| where service = "api" | summarize count() by ';
    expect(range).toEqual({
      startLineNumber: 2,
      startColumn: line2Prefix.length + 1,
      endLineNumber: 2,
      endColumn: line2Prefix.length + "servce".length + 1,
    });
  });

  it("converts multi-byte UTF-8 and astral emoji offsets accurately to UTF-16 columns", () => {
    // 'é' = 2 UTF-8 bytes / 1 UTF-16 unit
    // '日' = 3 UTF-8 bytes / 1 UTF-16 unit
    // '💡' = 4 UTF-8 bytes / 2 UTF-16 units (surrogate pair)
    const query = '# café\nfrom events | where message = "日💡" | bogus_stage';
    const span = utf8ByteIndex(query, "bogus_stage");

    const range = diagnosticToMonacoRange(query, {
      code: "LQL003",
      severity: "error",
      message: "unexpected token 'bogus_stage'",
      primary_span: span,
    });

    const line2Prefix = 'from events | where message = "日💡" | ';
    // JS string.length counts UTF-16 code units, which is exactly Monaco's column unit.
    expect(range).toEqual({
      startLineNumber: 2,
      startColumn: line2Prefix.length + 1,
      endLineNumber: 2,
      endColumn: line2Prefix.length + "bogus_stage".length + 1,
    });
  });

  it("snaps mid-character byte offsets and clamps out-of-range offsets safely", () => {
    const source = "aé💡z";
    // 'a' (0..1), 'é' (1..3), '💡' (3..7), 'z' (7..8)
    expect(utf8ByteOffsetToMonacoPosition(source, 0)).toEqual({ lineNumber: 1, column: 1 });
    expect(utf8ByteOffsetToMonacoPosition(source, 1)).toEqual({ lineNumber: 1, column: 2 });
    expect(utf8ByteOffsetToMonacoPosition(source, 2)).toEqual({ lineNumber: 1, column: 2 });
    expect(utf8ByteOffsetToMonacoPosition(source, 3)).toEqual({ lineNumber: 1, column: 3 });
    expect(utf8ByteOffsetToMonacoPosition(source, 5)).toEqual({ lineNumber: 1, column: 3 });
    expect(utf8ByteOffsetToMonacoPosition(source, 7)).toEqual({ lineNumber: 1, column: 5 });
    expect(utf8ByteOffsetToMonacoPosition(source, 999)).toEqual({ lineNumber: 1, column: 6 });
  });

  it("maps diagnostics to Monaco markers with code, severity, and EOF fallback", () => {
    const monaco = {
      MarkerSeverity: {
        Hint: 1,
        Info: 2,
        Warning: 4,
        Error: 8,
      },
    } as unknown as typeof MonacoType;

    const query = "from events | where";
    const markers = diagnosticsToMonacoMarkers(
      query,
      [
        {
          code: "LQL002",
          severity: "error",
          message: "unexpected end of input",
          primary_span: null,
        },
        {
          code: "LQL201",
          severity: "warning",
          message: "deprecated operator",
          primary_span: { start: 14, end: 19 },
        },
      ],
      monaco
    );

    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({
      source: LQL_MARKER_OWNER,
      code: "LQL002",
      severity: 8,
      message: "LQL002: unexpected end of input",
      startLineNumber: 1,
    });
    expect(markers[1]).toMatchObject({
      source: LQL_MARKER_OWNER,
      code: "LQL201",
      severity: 4,
      message: "LQL201: deprecated operator",
      startLineNumber: 1,
      startColumn: 15,
      endColumn: 20,
    });
  });
});

describe("Diagnostic merging and dynamic custom attribute extraction", () => {
  it("deduplicates overlapping client and server diagnostics while preserving server-only errors", () => {
    const shared = {
      code: "LQL102",
      severity: "error",
      message: "unknown field 'servce'",
      primary_span: { start: 35, end: 41 },
    };
    const serverOnly = {
      code: "LQL120",
      severity: "error",
      message: "field 'user.email' is blocked by policy",
      primary_span: { start: 20, end: 30 },
    };

    const merged = mergeDiagnostics([shared], [shared, serverOnly]);
    expect(merged).toEqual([shared, serverOnly]);
  });

  it("extracts valid, deduplicated attrs.* keys and rejects invalid LQL identifiers", () => {
    const events = [
      {
        event_id: "1",
        attrs: {
          region: "us-east",
          customer_tier: "enterprise",
          "bad|pipe": "inject",
          "has space": "nope",
          "bad-dash": "nope",
        },
      },
      {
        event_id: "2",
        attrs: {
          region: "eu-west",
          retry_count: 2,
        },
      },
    ];

    expect(extractCustomAttributes(events)).toEqual([
      "attrs.customer_tier",
      "attrs.region",
      "attrs.retry_count",
    ]);
  });
});

describe("LQL WASM validator bridge", () => {
  afterEach(() => {
    setLqlWasmValidatorForTests(undefined);
  });

  it("parses serialized Diagnostic JSON arrays from WASM errors", () => {
    const payload = JSON.stringify([
      {
        code: "LQL102",
        severity: "error",
        message: "unknown field 'servce'",
        primary_span: { start: 35, end: 41 },
        labels: [],
      },
    ]);

    expect(parseWasmDiagnostics(payload)).toEqual([
      {
        code: "LQL102",
        severity: "error",
        message: "unknown field 'servce'",
        primary_span: { start: 35, end: 41 },
        labels: undefined,
      },
    ]);
  });

  it("falls back gracefully to null when the WASM module fails to initialize", async () => {
    const failingLoader = vi.fn(async () => {
      throw new Error("failed to fetch wasm");
    });

    const validator = await loadLqlWasmValidator(failingLoader);
    expect(validator).toBeNull();
  });

  it("validates queries through an injected WASM validator", async () => {
    setLqlWasmValidatorForTests({
      validate(query: string) {
        if (query.includes("servce")) {
          return [
            {
              code: "LQL102",
              severity: "error",
              message: "unknown field 'servce'",
              primary_span: utf8ByteIndex(query, "servce"),
            },
          ];
        }
        return [];
      },
    });

    expect(await validateLqlWithWasm("from events | limit 10")).toEqual([]);
    const diagnostics = await validateLqlWithWasm("from events | summarize count() by servce");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics?.[0]?.code).toBe("LQL102");
  });
});

describe("Dynamic attrs.* completion provider", () => {
  it("registers dot trigger character and replaces dotted attrs. prefix cleanly", async () => {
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

    let dynamicAttrs = ["attrs.region", "attrs.customer_tier", "attrs.bad|key"];
    registerLqlCompletionProvider(monaco, () => dynamicAttrs);

    expect(registeredProvider).not.toBeNull();
    expect(registeredProvider!.triggerCharacters).toContain(".");

    const line = "from events | where attrs.";
    const model = {
      getWordUntilPosition: () => ({ word: "", startColumn: line.length + 1, endColumn: line.length + 1 }),
      getLineContent: () => line,
    } as unknown as MonacoType.editor.ITextModel;

    const result = await registeredProvider!.provideCompletionItems(
      model,
      { lineNumber: 1, column: line.length + 1 } as MonacoType.Position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );

    const attrItems = (result?.suggestions ?? []).filter(
      (item) => typeof item.label === "string" && item.label.startsWith("attrs.")
    );
    expect(attrItems.map((item) => item.label)).toEqual(["attrs.region", "attrs.customer_tier"]);
    expect(attrItems[0]?.range).toEqual({
      startLineNumber: 1,
      endLineNumber: 1,
      startColumn: line.indexOf("attrs.") + 1,
      endColumn: line.length + 1,
    });

    // Updating the provider with a new ref callback refreshes suggestions without re-registering.
    dynamicAttrs = ["attrs.retry_count"];
    registerLqlCompletionProvider(monaco, () => dynamicAttrs);
    expect(monaco.languages.registerCompletionItemProvider).toHaveBeenCalledOnce();

    const updated = await registeredProvider!.provideCompletionItems(
      model,
      { lineNumber: 1, column: line.length + 1 } as MonacoType.Position,
      {} as MonacoType.languages.CompletionContext,
      {} as MonacoType.CancellationToken
    );
    const updatedAttrs = (updated?.suggestions ?? []).filter(
      (item) => typeof item.label === "string" && item.label.startsWith("attrs.")
    );
    expect(updatedAttrs.map((item) => item.label)).toEqual(["attrs.retry_count"]);
  });
});
