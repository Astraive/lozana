import type * as MonacoType from "monaco-editor";
import type { LqlDiagnostic, LqlSpan } from "@/lib/api/events";
import { isLqlIdentifier } from "@/lib/lql/query-contract";
import type { LozaEvent } from "@/types/event";
import {
  initLqlWasm,
  validateLqlQuery,
  type LqlDiagnostic as WasmLqlDiagnostic,
} from "./wasm-client";

export const LQL_DIAGNOSTIC_OWNER = "lql-wasm";
export const LQL_MARKER_OWNER = "lql-diagnostics";
export const DEFAULT_VALIDATION_DEBOUNCE_MS = 200;

export interface LqlMonacoPosition {
  lineNumber: number;
  column: number;
}

export type MonacoPosition = LqlMonacoPosition;

export interface LqlMonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export type MonacoRange = LqlMonacoRange;

export interface ResolvedLqlDiagnostic {
  diagnostic: LqlDiagnostic;
  range: LqlMonacoRange;
  severity: "error" | "warning" | "info";
  formattedMessage: string;
}

export interface MarkerSeverityEnum {
  Error: number;
  Warning: number;
  Info: number;
  Hint?: number;
}

export const DEFAULT_MARKER_SEVERITY: MarkerSeverityEnum = {
  Error: 8,
  Warning: 4,
  Info: 2,
  Hint: 1,
};

function isValidSpan(span: unknown): span is LqlSpan {
  if (!span || typeof span !== "object") return false;
  const candidate = span as Record<string, unknown>;
  return (
    typeof candidate.start === "number" &&
    Number.isFinite(candidate.start) &&
    typeof candidate.end === "number" &&
    Number.isFinite(candidate.end)
  );
}

/**
 * Compute the UTF-8 byte length of any leading whitespace stripped when
 * submitting `trimmedQuery` from `rawQuery`, so server spans computed against
 * `trimmedQuery` align with the untrimmed Monaco model text.
 */
export function computeLeadingTrimByteOffset(
  rawQuery: string,
  trimmedQuery: string
): number {
  if (!trimmedQuery || rawQuery === trimmedQuery) return 0;
  const trimmedStart = rawQuery.indexOf(trimmedQuery);
  if (trimmedStart <= 0) return 0;
  const leading = rawQuery.slice(0, trimmedStart);
  let bytes = 0;
  for (let i = 0; i < leading.length; ) {
    const cp = leading.codePointAt(i)!;
    bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    i += cp > 0xffff ? 2 : 1;
  }
  return bytes;
}

/**
 * Convert a UTF-8 byte offset in `source` to a UTF-16 code-unit index usable by
 * JavaScript strings and Monaco Editor. Out-of-bounds offsets are clamped to
 * `[0, source.length]`, and offsets landing mid-character snap to the start of
 * that character.
 */
export function utf8ByteOffsetToUtf16Offset(source: string, byteOffset: number): number {
  if (!Number.isFinite(byteOffset) || byteOffset <= 0) {
    return 0;
  }

  let bytes = 0;
  let utf16Index = 0;

  while (utf16Index < source.length) {
    const codePoint = source.codePointAt(utf16Index)!;
    const utf16Len = codePoint > 0xffff ? 2 : 1;
    const utf8Len =
      codePoint <= 0x7f
        ? 1
        : codePoint <= 0x7ff
          ? 2
          : codePoint <= 0xffff
            ? 3
            : 4;

    if (bytes + utf8Len > byteOffset) {
      return utf16Index;
    }
    bytes += utf8Len;
    utf16Index += utf16Len;
    if (bytes === byteOffset) {
      return utf16Index;
    }
  }

  return source.length;
}

/**
 * Convert a 0-based UTF-8 byte offset in `source` (as emitted by the Rust LQL
 * lexer/analyzer) to a 1-based Monaco line number and 1-based UTF-16 code-unit
 * column. Mid-character byte offsets clamp to the start of the enclosing code
 * point, and out-of-range offsets clamp to the bounds of `source`.
 */
export function utf8ByteOffsetToLineColumn(
  source: string,
  byteOffset: number
): LqlMonacoPosition {
  const targetByte = Number.isFinite(byteOffset)
    ? Math.max(0, Math.floor(byteOffset))
    : 0;

  let lineNumber = 1;
  let column = 1;
  let currentByte = 0;

  for (let i = 0; i < source.length; ) {
    if (currentByte >= targetByte) {
      return { lineNumber, column };
    }
    const cp = source.codePointAt(i)!;
    const utf16Len = cp > 0xffff ? 2 : 1;
    const utf8Len =
      cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;

    if (currentByte + utf8Len > targetByte) {
      return { lineNumber, column };
    }

    currentByte += utf8Len;
    if (cp === 0x0a) {
      lineNumber += 1;
      column = 1;
    } else {
      column += utf16Len;
    }
    i += utf16Len;
  }

  return { lineNumber, column };
}

export const utf8ByteOffsetToMonacoPosition = utf8ByteOffsetToLineColumn;
export const utf8ByteOffsetToPosition = utf8ByteOffsetToLineColumn;

/** Convert a UTF-8 byte `LqlSpan` into a 1-based Monaco range. */
export function spanToMonacoRange(
  source: string,
  span: LqlSpan,
  byteOffsetDelta = 0
): LqlMonacoRange {
  const startByte = Math.max(0, span.start + byteOffsetDelta);
  const endByte = Math.max(startByte, span.end + byteOffsetDelta);
  const start = utf8ByteOffsetToLineColumn(source, startByte);
  const end = utf8ByteOffsetToLineColumn(source, endByte);
  return {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
  };
}

function ensureVisibleRange(range: LqlMonacoRange): LqlMonacoRange {
  if (
    range.startLineNumber === range.endLineNumber &&
    range.endColumn <= range.startColumn
  ) {
    return {
      ...range,
      endColumn: range.startColumn + 1,
    };
  }
  return range;
}

/**
 * Convert a half-open UTF-8 byte span `[start, end)` from the LQL compiler into
 * a 1-based UTF-16 Monaco range. Ensures non-empty width of at least 1 column
 * when the compiler reports a zero-width span so squiggles remain visible.
 */
export function utf8SpanToMonacoRange(
  source: string,
  span: LqlSpan,
  byteOffsetDelta = 0
): LqlMonacoRange {
  return ensureVisibleRange(spanToMonacoRange(source, span, byteOffsetDelta));
}

/** Format a diagnostic span as a compact `"Ln X, Col Y"` badge label. */
export function formatDiagnosticLocation(
  source: string,
  span?: LqlSpan | null,
  byteOffsetDelta = 0
): string | null {
  if (!isValidSpan(span)) {
    return null;
  }
  const range = spanToMonacoRange(source, span, byteOffsetDelta);
  return `Ln ${range.startLineNumber}, Col ${range.startColumn}`;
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

  return ensureVisibleRange(spanToMonacoRange(source, span));
}

/**
 * Resolve the primary navigable Monaco range for a diagnostic, falling back to
 * its first valid label span when `primary_span` is absent.
 */
export function diagnosticPrimaryRange(
  source: string,
  diagnostic: LqlDiagnostic,
  byteOffsetDelta = 0
): LqlMonacoRange | null {
  if (isValidSpan(diagnostic.primary_span)) {
    return spanToMonacoRange(source, diagnostic.primary_span, byteOffsetDelta);
  }
  if (Array.isArray(diagnostic.labels)) {
    for (const label of diagnostic.labels) {
      if (label && isValidSpan(label.span)) {
        return spanToMonacoRange(source, label.span, byteOffsetDelta);
      }
    }
  }
  return null;
}

/**
 * Convert an `LqlDiagnostic` into a 1-based Monaco range.
 *
 * Diagnostics without a `primary_span` or label span (such as unexpected EOF)
 * are anchored at the end of the query so the squiggle and cursor jump target
 * stay useful.
 */
export function diagnosticToMonacoRange(
  source: string,
  diagnostic: LqlDiagnostic,
  byteOffsetDelta = 0
): LqlMonacoRange {
  const primary = diagnosticPrimaryRange(source, diagnostic, byteOffsetDelta);
  if (primary) {
    return ensureVisibleRange(primary);
  }

  const endOfDoc = utf8ByteOffsetToLineColumn(source, Number.MAX_SAFE_INTEGER);
  const startColumn = Math.max(1, endOfDoc.column - 1);
  return {
    startLineNumber: endOfDoc.lineNumber,
    startColumn,
    endLineNumber: endOfDoc.lineNumber,
    endColumn: Math.max(startColumn + 1, endOfDoc.column),
  };
}

export function normalizeDiagnosticSeverity(
  severity?: string
): "error" | "warning" | "info" {
  const normalized = (severity ?? "error").toLowerCase();
  if (normalized === "warning" || normalized === "warn") return "warning";
  if (normalized === "info" || normalized === "hint") return "info";
  return "error";
}

export function formatDiagnosticMessage(diagnostic: LqlDiagnostic): string {
  const code = diagnostic.code?.trim();
  const message = diagnostic.message?.trim() || "LQL diagnostic error";
  if (!code) return message;
  if (message.startsWith(`${code}:`) || message.includes(`[${code}]`)) {
    return message;
  }
  return `${code}: ${message}`;
}

export function resolveDiagnostics(
  source: string,
  diagnostics: LqlDiagnostic[],
  byteOffsetDelta = 0
): ResolvedLqlDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    diagnostic,
    range: diagnosticToMonacoRange(source, diagnostic, byteOffsetDelta),
    severity: normalizeDiagnosticSeverity(diagnostic.severity),
    formattedMessage: formatDiagnosticMessage(diagnostic),
  }));
}

function extractSeverityEnum(
  monacoOrSeverity?: typeof MonacoType | MarkerSeverityEnum
): MarkerSeverityEnum {
  if (!monacoOrSeverity) return DEFAULT_MARKER_SEVERITY;
  if (
    "MarkerSeverity" in monacoOrSeverity &&
    monacoOrSeverity.MarkerSeverity
  ) {
    return monacoOrSeverity.MarkerSeverity;
  }
  return monacoOrSeverity as MarkerSeverityEnum;
}

function resolveSeverity(
  severity: string | undefined,
  severityEnum: MarkerSeverityEnum
): number {
  switch ((severity ?? "").toLowerCase()) {
    case "warning":
    case "warn":
      return severityEnum.Warning;
    case "info":
      return severityEnum.Info;
    case "hint":
      return severityEnum.Hint ?? severityEnum.Info;
    default:
      return severityEnum.Error;
  }
}

/**
 * Map `LqlDiagnostic` entries (`primary_span` and `labels`) to Monaco
 * `IMarkerData` objects suitable for `monaco.editor.setModelMarkers`.
 */
export function diagnosticsToMonacoMarkers(
  source: string,
  diagnostics: LqlDiagnostic[],
  monacoOrSeverity: typeof MonacoType | MarkerSeverityEnum = DEFAULT_MARKER_SEVERITY,
  byteOffsetDelta = 0
): MonacoType.editor.IMarkerData[] {
  const severityEnum = extractSeverityEnum(monacoOrSeverity);
  const markers: MonacoType.editor.IMarkerData[] = [];

  for (const diagnostic of diagnostics) {
    const primarySeverity = resolveSeverity(diagnostic.severity, severityEnum);
    const hasPrimary = isValidSpan(diagnostic.primary_span);
    const validLabels = Array.isArray(diagnostic.labels)
      ? diagnostic.labels.filter((label) => label && isValidSpan(label.span))
      : [];

    if (hasPrimary && diagnostic.primary_span) {
      const range = ensureVisibleRange(
        spanToMonacoRange(source, diagnostic.primary_span, byteOffsetDelta)
      );
      markers.push({
        severity: primarySeverity,
        source: LQL_MARKER_OWNER,
        code: diagnostic.code,
        message: diagnostic.message?.trim() || "LQL diagnostic error",
        ...range,
      });
    } else if (validLabels.length === 0) {
      const range = diagnosticToMonacoRange(source, diagnostic, byteOffsetDelta);
      markers.push({
        severity: primarySeverity,
        source: LQL_MARKER_OWNER,
        code: diagnostic.code,
        message: diagnostic.message?.trim() || "LQL diagnostic error",
        ...range,
      });
    }

    for (const label of validLabels) {
      if (
        hasPrimary &&
        diagnostic.primary_span &&
        label.span.start === diagnostic.primary_span.start &&
        label.span.end === diagnostic.primary_span.end &&
        (!label.message || label.message === diagnostic.message)
      ) {
        continue;
      }
      const range = ensureVisibleRange(
        spanToMonacoRange(source, label.span, byteOffsetDelta)
      );
      markers.push({
        severity: hasPrimary ? severityEnum.Info : primarySeverity,
        source: LQL_MARKER_OWNER,
        code: diagnostic.code,
        message: label.message || diagnostic.message || "LQL diagnostic error",
        ...range,
      });
    }
  }

  return markers;
}

function shiftDiagnosticSpans(
  diagnostic: LqlDiagnostic,
  byteOffsetDelta: number
): LqlDiagnostic {
  if (byteOffsetDelta === 0) return diagnostic;
  return {
    ...diagnostic,
    primary_span: isValidSpan(diagnostic.primary_span)
      ? {
          start: diagnostic.primary_span.start + byteOffsetDelta,
          end: diagnostic.primary_span.end + byteOffsetDelta,
        }
      : diagnostic.primary_span,
    labels: Array.isArray(diagnostic.labels)
      ? diagnostic.labels.map((label) =>
          label && isValidSpan(label.span)
            ? {
                ...label,
                span: {
                  start: label.span.start + byteOffsetDelta,
                  end: label.span.end + byteOffsetDelta,
                },
              }
            : label
        )
      : diagnostic.labels,
  };
}

/**
 * Merge client-side WASM diagnostics with server-returned `/lql/query`
 * diagnostics, deduplicating identical spans and messages.
 */
export function mergeDiagnostics(
  clientDiagnostics: LqlDiagnostic[],
  serverDiagnostics: LqlDiagnostic[],
  serverByteOffsetDelta = 0
): LqlDiagnostic[] {
  const merged: LqlDiagnostic[] = [];
  const seen = new Set<string>();

  const shiftedServer =
    serverByteOffsetDelta !== 0
      ? serverDiagnostics.map((d) => shiftDiagnosticSpans(d, serverByteOffsetDelta))
      : serverDiagnostics;

  for (const diagnostic of [...clientDiagnostics, ...shiftedServer]) {
    const span = isValidSpan(diagnostic.primary_span)
      ? `${diagnostic.primary_span.start}:${diagnostic.primary_span.end}`
      : "none";
    const key = `${diagnostic.code ?? ""}|${normalizeDiagnosticSeverity(diagnostic.severity)}|${diagnostic.message}|${span}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(diagnostic);
  }

  return merged;
}

/**
 * Extract valid, deduplicated `attrs.*` field paths from loaded event rows.
 * Only keys that pass `isLqlIdentifier` are returned so autocomplete never
 * inserts invalid LQL syntax.
 */
export function extractCustomAttributes(
  events: (LozaEvent | Record<string, unknown>)[]
): string[] {
  if (!events || events.length === 0) return [];

  const keys = new Set<string>();
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const attrs = (event as Record<string, unknown>).attrs;
    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) continue;

    for (const attrKey of Object.keys(attrs as Record<string, unknown>)) {
      const fullKey = attrKey.startsWith("attrs.") ? attrKey : `attrs.${attrKey}`;
      if (isLqlIdentifier(fullKey)) {
        keys.add(fullKey);
      }
    }
  }

  return Array.from(keys).sort();
}

function toMarkerSeverity(
  severity: WasmLqlDiagnostic["severity"],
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
  diagnostics: WasmLqlDiagnostic[],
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
  validator?: (query: string) => Promise<WasmLqlDiagnostic[] | null>;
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
