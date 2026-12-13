import type * as MonacoType from "monaco-editor";
import { initLqlWasm, validateLqlQuery, type LqlDiagnostic, type LqlSpan } from "./wasm-client";

export const LQL_DIAGNOSTIC_OWNER = "lql-wasm";
export const DEFAULT_VALIDATION_DEBOUNCE_MS = 200;

export interface MonacoPosition {
  lineNumber: number;
  column: number;
}

export interface MonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

function utf8ByteLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * Convert a 0-based UTF-8 byte offset (as emitted by the Rust LQL lexer/analyzer)
 * into a 1-based Monaco `{ lineNumber, column }` measured in UTF-16 code units.
 */
export function utf8ByteOffsetToPosition(source: string, byteOffset: number): MonacoPosition {
  const target = Math.max(0, byteOffset);
  let lineNumber = 1;
  let column = 1;
  let currentBytes = 0;

  let index = 0;
  while (index < source.length) {
    if (currentBytes >= target) {
      return { lineNumber, column };
    }
    const codePoint = source.codePointAt(index)!;
    const charBytes = utf8ByteLength(codePoint);
    const utf16Units = codePoint > 0xffff ? 2 : 1;

    // If the target byte offset falls inside a multi-byte character, snap to its start.
    if (currentBytes + charBytes > target) {
      return { lineNumber, column };
    }

    currentBytes += charBytes;
    if (codePoint === 0x0a) {
      lineNumber += 1;
      column = 1;
    } else {
      column += utf16Units;
    }
    index += utf16Units;
  }

  return { lineNumber, column };
}

/**
 * Convert a Rust UTF-8 byte span into a Monaco 1-based UTF-16 range.
 * Ensures the range is non-empty when possible so Monaco renders a visible squiggle.
 */
export function utf8ByteSpanToRange(source: string, span: LqlSpan | null): MonacoRange {
  if (!span) {
    const end = utf8ByteOffsetToPosition(source, Number.MAX_SAFE_INTEGER);
    return {
      startLineNumber: end.lineNumber,
      startColumn: Math.max(1, end.column - 1),
      endLineNumber: end.lineNumber,
      endColumn: Math.max(end.column, 2),
    };
  }

  const startPos = utf8ByteOffsetToPosition(source, span.start);
  const clampedEnd = Math.max(span.start, span.end);
  const endPos = utf8ByteOffsetToPosition(source, clampedEnd);

  if (startPos.lineNumber === endPos.lineNumber && endPos.column <= startPos.column) {
    return {
      startLineNumber: startPos.lineNumber,
      startColumn: startPos.column,
      endLineNumber: startPos.lineNumber,
      endColumn: startPos.column + 1,
    };
  }

  return {
    startLineNumber: startPos.lineNumber,
    startColumn: startPos.column,
    endLineNumber: endPos.lineNumber,
    endColumn: endPos.column,
  };
}

function toMarkerSeverity(
  severity: LqlDiagnostic["severity"],
  monaco: typeof MonacoType
): MonacoType.MarkerSeverity {
  switch (severity) {
    case "warning":
      return monaco.MarkerSeverity?.Warning ?? 4;
    case "info":
      return monaco.MarkerSeverity?.Info ?? 2;
    case "error":
    default:
      return monaco.MarkerSeverity?.Error ?? 8;
  }
}

export function diagnosticsToMarkers(
  source: string,
  diagnostics: LqlDiagnostic[],
  monaco: typeof MonacoType
): MonacoType.editor.IMarkerData[] {
  return diagnostics.map((diag) => {
    const range = utf8ByteSpanToRange(source, diag.primary_span);
    return {
      severity: toMarkerSeverity(diag.severity, monaco),
      message: diag.message,
      code: diag.code,
      source: "LQL",
      ...range,
    };
  });
}

export interface AttachLqlDiagnosticsOptions {
  debounceMs?: number;
  validator?: (query: string) => Promise<LqlDiagnostic[] | null>;
}

/**
 * Attach debounced client-side WASM LQL diagnostics to a Monaco editor instance.
 * Degrades gracefully by clearing markers and skipping diagnostics if WASM fails to load.
 */
export function attachLqlDiagnostics(
  editor: MonacoType.editor.IStandaloneCodeEditor,
  monaco: typeof MonacoType,
  options: AttachLqlDiagnosticsOptions = {}
): { dispose: () => void } {
  if (
    typeof editor?.getModel !== "function" ||
    typeof editor?.onDidChangeModelContent !== "function"
  ) {
    return { dispose: () => {} };
  }

  const debounceMs = options.debounceMs ?? DEFAULT_VALIDATION_DEBOUNCE_MS;
  const validator = options.validator ?? validateLqlQuery;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let requestSeq = 0;

  // Trigger non-blocking WASM initialization in the background when using default validator.
  if (!options.validator) {
    void initLqlWasm();
  }

  const runValidation = async () => {
    if (disposed) return;
    const model = editor.getModel();
    if (!model) return;

    const query = model.getValue();
    const seq = ++requestSeq;

    if (!query.trim()) {
      monaco.editor.setModelMarkers(model, LQL_DIAGNOSTIC_OWNER, []);
      return;
    }

    const diagnostics = await validator(query);
    if (disposed || seq !== requestSeq) return;

    const currentModel = editor.getModel();
    if (!currentModel || currentModel !== model) return;

    if (diagnostics === null) {
      monaco.editor.setModelMarkers(currentModel, LQL_DIAGNOSTIC_OWNER, []);
      return;
    }

    const markers = diagnosticsToMarkers(query, diagnostics, monaco);
    monaco.editor.setModelMarkers(currentModel, LQL_DIAGNOSTIC_OWNER, markers);
  };

  const scheduleValidation = () => {
    if (disposed) return;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      void runValidation();
    }, debounceMs);
  };

  const contentDisposable = editor.onDidChangeModelContent(scheduleValidation);
  const modelDisposable = editor.onDidChangeModel?.(scheduleValidation);

  // Run an initial debounced check for the existing query value.
  scheduleValidation();

  return {
    dispose: () => {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      contentDisposable?.dispose();
      modelDisposable?.dispose();
      const model = editor.getModel();
      if (model) {
        monaco.editor.setModelMarkers(model, LQL_DIAGNOSTIC_OWNER, []);
      }
    },
  };
}
