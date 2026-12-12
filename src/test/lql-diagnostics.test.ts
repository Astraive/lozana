import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as MonacoType from "monaco-editor";
import {
  LQL_DIAGNOSTIC_OWNER,
  attachLqlDiagnostics,
  diagnosticsToMarkers,
  utf8ByteOffsetToPosition,
  utf8ByteSpanToRange,
} from "@/lib/lql/diagnostics";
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
