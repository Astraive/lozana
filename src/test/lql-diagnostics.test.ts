import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as MonacoType from "monaco-editor";
import {
  DEFAULT_MARKER_SEVERITY,
  LQL_DIAGNOSTIC_OWNER,
  LQL_MARKER_OWNER,
  attachLqlDiagnostics,
  computeLeadingTrimByteOffset,
  diagnosticPrimaryRange,
  diagnosticToMonacoRange,
  diagnosticsToMarkers,
  diagnosticsToMonacoMarkers,
  extractCustomAttributes,
  formatDiagnosticLocation,
  formatDiagnosticMessage,
  mergeDiagnostics,
  spanToMonacoRange,
  utf8ByteOffsetToLineColumn,
  utf8ByteOffsetToMonacoPosition,
  utf8ByteOffsetToPosition,
  utf8ByteOffsetToUtf16Offset,
  utf8ByteSpanToRange,
  utf8SpanToMonacoRange,
} from "@/lib/lql/diagnostics";
import { checkLqlQuery, type LqlDiagnostic } from "@/lib/api/events";
import { useAppStore } from "@/stores/app.store";
import {
  loadLqlWasmValidator,
  parseWasmDiagnostics,
  setLqlWasmValidatorForTests,
  validateLqlWithWasm,
} from "@/lib/lql/wasm-validator";
import {
  LQL_CATALOG,
  __resetLqlWasmForTests,
  getKnownFields,
  initLqlWasm,
  validateLqlQuery,
} from "@/lib/lql/wasm-client";

const wasmPath = path.join(
  fileURLToPath(new URL("../../vendor/lql-wasm/", import.meta.url)),
  "lql_bg.wasm"
);

describe("UTF-8 byte offset to Monaco UTF-16 position mapping", () => {
  it("maps ASCII and multiline positions accurately", () => {
    const src = 'from events\n| where level = "error"';
    expect(utf8ByteOffsetToPosition(src, 0)).toEqual({ lineNumber: 1, column: 1 });
    expect(utf8ByteOffsetToPosition(src, 11)).toEqual({ lineNumber: 1, column: 12 });
    expect(utf8ByteOffsetToPosition(src, 12)).toEqual({ lineNumber: 2, column: 1 });
    expect(utf8ByteOffsetToPosition(src, 20)).toEqual({ lineNumber: 2, column: 9 });
  });

  it("maps multibyte UTF-8 characters and 4-byte emoji surrogate pairs to exact UTF-16 columns", () => {
    // 'é' = 2 UTF-8 bytes, 1 UTF-16 code unit
    // '日' = 3 UTF-8 bytes, 1 UTF-16 code unit
    // '😀' = 4 UTF-8 bytes, 2 UTF-16 code units (surrogate pair)
    const src = "aé日😀z";
    // Byte offsets: a=0, é=1..3, 日=3..6, 😀=6..10, z=10..11
    // UTF-16 cols:  a=1, é=2,    日=3,    😀=4..6,  z=6
    expect(utf8ByteOffsetToPosition(src, 0)).toEqual({ lineNumber: 1, column: 1 });
    expect(utf8ByteOffsetToPosition(src, 1)).toEqual({ lineNumber: 1, column: 2 });
    // Mid-character byte offset snaps to the start of 'é'
    expect(utf8ByteOffsetToPosition(src, 2)).toEqual({ lineNumber: 1, column: 2 });
    expect(utf8ByteOffsetToPosition(src, 3)).toEqual({ lineNumber: 1, column: 3 });
    expect(utf8ByteOffsetToPosition(src, 6)).toEqual({ lineNumber: 1, column: 4 });
    // After '😀', UTF-16 column advances by 2 (4 -> 6)
    expect(utf8ByteOffsetToPosition(src, 10)).toEqual({ lineNumber: 1, column: 6 });

    const range = utf8ByteSpanToRange(src, { start: 10, end: 11 });
    expect(range).toEqual({
      startLineNumber: 1,
      startColumn: 6,
      endLineNumber: 1,
      endColumn: 7,
    });
  });

  it("handles null spans cleanly", () => {
    const range = utf8ByteSpanToRange("from events", null);
    expect(range.startLineNumber).toBe(1);
    expect(range.endColumn).toBeGreaterThan(range.startColumn);
  });
});

describe("Debounced Monaco LQL diagnostics", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    __resetLqlWasmForTests();
  });

  it("debounces validation and sets markers on invalid queries", async () => {
    const listenerHolder: { cb: (() => void) | null } = { cb: null };
    let currentValue = 'from events | where level == "error"';

    const model = {
      getValue: () => currentValue,
    } as unknown as MonacoType.editor.ITextModel;

    const editor = {
      getModel: () => model,
      onDidChangeModelContent: (cb: () => void) => {
        listenerHolder.cb = cb;
        return { dispose: vi.fn() };
      },
      onDidChangeModel: () => ({ dispose: vi.fn() }),
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    const setModelMarkers = vi.fn();
    const monaco = {
      MarkerSeverity: { Error: 8, Warning: 4, Info: 2 },
      editor: { setModelMarkers },
    } as unknown as typeof MonacoType;

    const validator = vi.fn(async (query: string) => {
      if (query.includes("==")) {
        const idx = query.indexOf("==");
        return [
          {
            code: "LQL003",
            severity: "error" as const,
            message: "unexpected token '='",
            primary_span: { start: idx + 1, end: idx + 2 },
          },
        ];
      }
      return [];
    });

    const disposable = attachLqlDiagnostics(editor, monaco, { debounceMs: 200, validator });

    // Not called before debounce fires
    expect(validator).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(validator).toHaveBeenCalledTimes(1);
    expect(setModelMarkers).toHaveBeenCalledWith(
      model,
      LQL_DIAGNOSTIC_OWNER,
      expect.arrayContaining([
        expect.objectContaining({
          severity: 8,
          message: "unexpected token '='",
          startLineNumber: 1,
          startColumn: 28,
          endColumn: 29,
        }),
      ])
    );

    // Rapid edits coalesce into one validation call
    currentValue = 'from events | where level = "error"';
    listenerHolder.cb?.();
    await vi.advanceTimersByTimeAsync(100);
    listenerHolder.cb?.();
    await vi.advanceTimersByTimeAsync(200);

    expect(validator).toHaveBeenCalledTimes(2);
    expect(setModelMarkers).toHaveBeenLastCalledWith(model, LQL_DIAGNOSTIC_OWNER, []);

    disposable.dispose();
  });

  it("degrades gracefully when WASM fails to initialize", async () => {
    __resetLqlWasmForTests();
    const ready = await initLqlWasm(async () => {
      throw new Error("WASM blocked by CSP");
    });
    expect(ready).toBe(false);
    expect(await validateLqlQuery("from events")).toBeNull();
    // Build-time catalog fields remain available
    expect(getKnownFields()).toEqual(LQL_CATALOG.fields);
  });
});

describe("Vendored LQL WASM artifact integration", () => {
  it("executes real Rust WASM validate(), known_fields(), and language_catalog()", async () => {
    const wasmModule = await import("../../vendor/lql-wasm/lql.js");
    const wasmBytes = readFileSync(wasmPath);
    wasmModule.initSync({ module: wasmBytes });

    // Valid query succeeds
    expect(wasmModule.validate('from events | where level = "error" | limit 10')).toBe("{}");

    // Invalid == operator throws structured JSON diagnostics
    let rawErr: unknown = null;
    try {
      wasmModule.validate('from events | where level == "error"');
    } catch (err) {
      rawErr = err;
    }
    expect(typeof rawErr).toBe("string");
    const parsed = JSON.parse(rawErr as string);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThan(0);

    // Unknown function lower() is rejected
    let fnErr: unknown = null;
    try {
      wasmModule.validate('from events | extend x = lower(service)');
    } catch (err) {
      fnErr = err;
    }
    expect(typeof fnErr).toBe("string");
    expect(fnErr as string).toContain("lower");

    // Bad arity is rejected
    let arityErr: unknown = null;
    try {
      wasmModule.validate("from events | extend x = abs(duration_ms, 2)");
    } catch (err) {
      arityErr = err;
    }
    expect(typeof arityErr).toBe("string");

    // Multibyte UTF-8 span maps cleanly to Monaco markers
    const multibyteQuery = 'from events | where message = "😀" | extend x = lower(service)';
    let multiErr: unknown = null;
    try {
      wasmModule.validate(multibyteQuery);
    } catch (err) {
      multiErr = err;
    }
    const multiDiags = JSON.parse(multiErr as string);
    const markers = diagnosticsToMarkers(multibyteQuery, multiDiags, {
      MarkerSeverity: { Error: 8, Warning: 4, Info: 2 },
    } as unknown as typeof MonacoType);
    expect(markers[0].startColumn).toBe(multibyteQuery.indexOf("lower") + 1);
    expect(markers[0].endColumn).toBe(multibyteQuery.indexOf("lower") + "lower".length + 1);

    // known_fields() and language_catalog() match the vendored JSON catalog
    expect(JSON.parse(wasmModule.known_fields())).toEqual(LQL_CATALOG.fields);
    expect(JSON.parse(wasmModule.language_catalog())).toEqual(LQL_CATALOG);
  });
});

function utf8ByteIndex(source: string, needle: string): { start: number; end: number } {
  const encoder = new TextEncoder();
  const charIndex = source.indexOf(needle);
  if (charIndex < 0) throw new Error(`needle not found: ${needle}`);
  const start = encoder.encode(source.slice(0, charIndex)).length;
  const end = start + encoder.encode(needle).length;
  return { start, end };
}

describe("UTF-8 byte span to Monaco UTF-16 position conversion", () => {
  it("converts ASCII == span to exact 1-based line and column range", () => {
    const query = 'from events | where service == "api"';
    const startByte = new TextEncoder().encode("from events | where service ").length; // 28
    const range = utf8SpanToMonacoRange(query, { start: startByte, end: startByte + 2 });

    expect(range).toEqual({
      startLineNumber: 1,
      startColumn: 29,
      endLineNumber: 1,
      endColumn: 31,
    });
    expect(formatDiagnosticLocation(query, { start: startByte, end: startByte + 2 })).toBe(
      "Ln 1, Col 29"
    );
  });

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

  it("converts single-line and multi-line ASCII byte offsets via spanToMonacoRange", () => {
    const query =
      'from events | where attrs.region = "us-east"\n| summarize count() by servce | limit 100';
    const start = query.indexOf("servce");
    const end = start + "servce".length;

    expect(spanToMonacoRange(query, { start, end })).toEqual({
      startLineNumber: 2,
      startColumn: 24,
      endLineNumber: 2,
      endColumn: 30,
    });
  });

  it("handles 2-byte UTF-8 characters and clamps mid-character offsets", () => {
    // 'é' is 2 UTF-8 bytes (offsets 1..3) and 1 UTF-16 code unit.
    const source = "aé\nb";
    expect(utf8ByteOffsetToLineColumn(source, 0)).toEqual({ lineNumber: 1, column: 1 });
    expect(utf8ByteOffsetToLineColumn(source, 1)).toEqual({ lineNumber: 1, column: 2 });
    expect(utf8ByteOffsetToLineColumn(source, 2)).toEqual({ lineNumber: 1, column: 2 });
    expect(utf8ByteOffsetToLineColumn(source, 3)).toEqual({ lineNumber: 1, column: 3 });
    expect(utf8ByteOffsetToLineColumn(source, 4)).toEqual({ lineNumber: 2, column: 1 });
    expect(utf8ByteOffsetToLineColumn(source, 999)).toEqual({ lineNumber: 2, column: 2 });
  });

  it("handles 2-byte UTF-8 accented characters and 4-byte emoji surrogate pairs", () => {
    // 'é' is 2 UTF-8 bytes / 1 UTF-16 code unit
    // '🚀' is 4 UTF-8 bytes / 2 UTF-16 code units (surrogate pair)
    const prefix = 'from events | where msg = "héllo 🚀" and service ';
    const query = `${prefix}== "api"`;
    const prefixBytes = new TextEncoder().encode(prefix).length;

    expect(utf8ByteOffsetToUtf16Offset(query, prefixBytes)).toBe(prefix.length);

    const range = utf8SpanToMonacoRange(query, {
      start: prefixBytes,
      end: prefixBytes + 2,
    });

    expect(range).toEqual({
      startLineNumber: 1,
      startColumn: prefix.length + 1,
      endLineNumber: 1,
      endColumn: prefix.length + 3,
    });
    expect(query.slice(range.startColumn - 1, range.endColumn - 1)).toBe("==");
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

  it("converts 4-byte UTF-8 emoji into 2 UTF-16 code units for Monaco columns", () => {
    // '😀' is 4 UTF-8 bytes and 2 UTF-16 code units.
    const query = 'from events | where msg = "😀" | project bad_col';
    const encoder = new TextEncoder();
    const prefix = 'from events | where msg = "😀" | project ';
    const startByte = encoder.encode(prefix).length;
    const endByte = startByte + encoder.encode("bad_col").length;

    const range = spanToMonacoRange(query, { start: startByte, end: endByte });
    expect(range).toEqual({
      startLineNumber: 1,
      startColumn: prefix.length + 1,
      endLineNumber: 1,
      endColumn: prefix.length + "bad_col".length + 1,
    });
  });

  it("handles multiline queries with multi-byte characters on earlier lines", () => {
    const line1 = 'from events | where msg = "日本語"';
    const line2Prefix = "| where service ";
    const query = `${line1}\n${line2Prefix}== "api"`;
    const startByte = new TextEncoder().encode(`${line1}\n${line2Prefix}`).length;

    const range = utf8SpanToMonacoRange(query, { start: startByte, end: startByte + 2 });
    expect(range).toEqual({
      startLineNumber: 2,
      startColumn: line2Prefix.length + 1,
      endLineNumber: 2,
      endColumn: line2Prefix.length + 3,
    });
    expect(formatDiagnosticLocation(query, { start: startByte, end: startByte + 2 })).toBe(
      `Ln 2, Col ${line2Prefix.length + 1}`
    );
  });

  it("clamps out-of-bounds and zero-width spans safely", () => {
    const query = "from events";
    const zeroWidth = utf8SpanToMonacoRange(query, { start: 5, end: 5 });
    expect(zeroWidth).toEqual({
      startLineNumber: 1,
      startColumn: 6,
      endLineNumber: 1,
      endColumn: 7,
    });

    const outOfBounds = utf8SpanToMonacoRange(query, { start: 999, end: 1005 });
    expect(outOfBounds.startLineNumber).toBe(1);
    expect(outOfBounds.startColumn).toBe(query.length + 1);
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

  it("accounts for leading whitespace trimmed before submitting to /lql/query", () => {
    const raw = "\n  from events | where bad = 1";
    const trimmed = raw.trim();
    const delta = computeLeadingTrimByteOffset(raw, trimmed);
    const startInTrimmed = trimmed.indexOf("bad");
    const range = spanToMonacoRange(
      raw,
      { start: startInTrimmed, end: startInTrimmed + 3 },
      delta
    );
    expect(range).toEqual({
      startLineNumber: 2,
      startColumn: 23,
      endLineNumber: 2,
      endColumn: 26,
    });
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
      message: "unexpected end of input",
      startLineNumber: 1,
    });
    expect(markers[1]).toMatchObject({
      source: LQL_MARKER_OWNER,
      code: "LQL201",
      severity: 4,
      message: "deprecated operator",
      startLineNumber: 1,
      startColumn: 15,
      endColumn: 20,
    });
    expect(
      formatDiagnosticMessage({
        code: "LQL002",
        severity: "error",
        message: "unexpected end of input",
      })
    ).toBe("LQL002: unexpected end of input");
  });

  it("maps primary_span and labels to Monaco markers and avoids duplicating identical label spans", () => {
    const query = "from events | where foo = bar";
    const fooStart = query.indexOf("foo");
    const barStart = query.indexOf("bar");

    const diagnostics: LqlDiagnostic[] = [
      {
        code: "LQL102",
        severity: "error",
        message: "unknown field 'foo'",
        primary_span: { start: fooStart, end: fooStart + 3 },
        labels: [
          // Identical to primary_span + same message -> deduplicated
          { span: { start: fooStart, end: fooStart + 3 }, message: "unknown field 'foo'" },
          // Distinct secondary label -> Info marker
          { span: { start: barStart, end: barStart + 3 }, message: "compared with unknown field 'bar'" },
        ],
      },
    ];

    const markers = diagnosticsToMonacoMarkers(query, diagnostics, DEFAULT_MARKER_SEVERITY);
    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({
      severity: DEFAULT_MARKER_SEVERITY.Error,
      code: "LQL102",
      message: "unknown field 'foo'",
      startLineNumber: 1,
      startColumn: fooStart + 1,
      endLineNumber: 1,
      endColumn: fooStart + 4,
    });
    expect(markers[1]).toMatchObject({
      severity: DEFAULT_MARKER_SEVERITY.Info,
      code: "LQL102",
      message: "compared with unknown field 'bar'",
      startLineNumber: 1,
      startColumn: barStart + 1,
      endLineNumber: 1,
      endColumn: barStart + 4,
    });
  });

  it("expands zero-width spans to 1 column for visible squiggles and resolves label fallback ranges", () => {
    const query = "from events | limit";
    const emptyDiag: LqlDiagnostic = {
      code: "LQL003",
      severity: "warning",
      message: "expected integer",
      primary_span: { start: 19, end: 19 },
    };
    const markers = diagnosticsToMonacoMarkers(query, [emptyDiag], DEFAULT_MARKER_SEVERITY);
    expect(markers[0]).toMatchObject({
      severity: DEFAULT_MARKER_SEVERITY.Warning,
      startLineNumber: 1,
      startColumn: 20,
      endLineNumber: 1,
      endColumn: 21,
    });

    const labelOnlyDiag: LqlDiagnostic = {
      code: "LQL103",
      message: "type mismatch",
      primary_span: null,
      labels: [{ span: { start: 5, end: 11 }, message: "source here" }],
    };
    expect(diagnosticPrimaryRange(query, labelOnlyDiag)).toEqual({
      startLineNumber: 1,
      startColumn: 6,
      endLineNumber: 1,
      endColumn: 12,
    });
  });
});

describe("checkLqlQuery abort cancellation and response parsing", () => {
  beforeEach(() => {
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      activeCollector: "",
      apiKey: "",
    });
    vi.restoreAllMocks();
  });

  it("sends POST /lql/check and parses structured diagnostics", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          diagnostics: [
            {
              code: "LQL003",
              severity: "error",
              message: "unexpected token '=='",
              primary_span: { start: 28, end: 30 },
              labels: [],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const res = await checkLqlQuery('from events | where service == "api"', {
      connection: "primary",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://localhost:9308/lql/check");
    expect(res.ok).toBe(false);
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0].primary_span).toEqual({ start: 28, end: 30 });
  });

  it("aborts an in-flight checkLqlQuery request when the AbortController aborts", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const promise = checkLqlQuery('from events | where service = "api"', {
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toThrow(/Aborted/i);
    expect(capturedSignal?.aborted).toBe(true);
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
