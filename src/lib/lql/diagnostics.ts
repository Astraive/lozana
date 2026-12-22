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

/**
 * Safely extract `LqlDiagnostic[]` from an unknown query error (such as
 * `LqlQueryError`) without requiring `instanceof` checks against runtime class
 * exports.
 */
export function extractLqlDiagnostics(error: unknown): LqlDiagnostic[] {
  if (!error || typeof error !== "object") return [];
  const candidate = (error as { diagnostics?: unknown }).diagnostics;
  if (!Array.isArray(candidate)) return [];
  return candidate.filter(
    (item): item is LqlDiagnostic =>
      Boolean(item) && typeof item === "object" && typeof (item as { message?: unknown }).message === "string",
  );
}

interface LineOffsetTable {
  lineStarts: number[];
  length: number;
}

function buildLineOffsetTable(text: string): LineOffsetTable {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  return { lineStarts, length: text.length };
}

function offsetToPosition(
  table: LineOffsetTable,
  rawOffset: number,
): { lineNumber: number; column: number } {
  const offset = Math.max(0, Math.min(rawOffset, table.length));
  let low = 0;
  let high = table.lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (table.lineStarts[mid] <= offset) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const lineIndex = Math.max(0, high);
  return {
    lineNumber: lineIndex + 1,
    column: offset - table.lineStarts[lineIndex] + 1,
  };
}

function resolveMarkerSeverity(
  severity: string | undefined,
  severityEnum: MarkerSeverityEnum = DEFAULT_MARKER_SEVERITY,
): MonacoType.MarkerSeverity {
  const normalized = (severity ?? "error").toLowerCase();
  if (normalized === "warning" || normalized === "warn") {
    return severityEnum.Warning as MonacoType.MarkerSeverity;
  }
  if (normalized === "info") {
    return severityEnum.Info as MonacoType.MarkerSeverity;
  }
  if (normalized === "hint") {
    return (severityEnum.Hint ?? DEFAULT_MARKER_SEVERITY.Hint ?? 1) as MonacoType.MarkerSeverity;
  }
  return severityEnum.Error as MonacoType.MarkerSeverity;
}

/**
 * When Explore injects `| where timestamp >= ...` into `executedQuery` before
 * submitting to the backend, spans occurring after the injected clause are
 * shifted forward. Compute the prefix/insertion delta so offsets map back to
 * the raw editor text.
 */
function adjustSpanOffsetForInjectedPrefix(
  offset: number,
  editorQuery: string,
  executedQuery?: string,
): number {
  if (!executedQuery || executedQuery === editorQuery) return offset;
  const trimmedEditor = editorQuery.trim();
  const trimmedExecuted = executedQuery.trim();
  if (trimmedExecuted.length <= trimmedEditor.length) return offset;

  // Find longest common prefix between trimmed editor query and executed query.
  let prefixLen = 0;
  while (
    prefixLen < trimmedEditor.length &&
    prefixLen < trimmedExecuted.length &&
    trimmedEditor[prefixLen] === trimmedExecuted[prefixLen]
  ) {
    prefixLen += 1;
  }

  const delta = trimmedExecuted.length - trimmedEditor.length;
  const leadingWhitespace = editorQuery.length - editorQuery.trimStart().length;

  // Check if the remainder after the injected segment matches the editor suffix.
  if (trimmedExecuted.slice(prefixLen + delta) === trimmedEditor.slice(prefixLen)) {
    if (offset >= prefixLen + delta) {
      return offset - delta + leadingWhitespace;
    }
    if (offset >= prefixLen) {
      return prefixLen + leadingWhitespace;
    }
  }
  return offset + leadingWhitespace;
}

function offsetsToRange(
  table: LineOffsetTable,
  rawStart: number,
  rawEnd: number,
): LqlMonacoRange {
  const safeStart = Math.max(0, Math.min(rawStart, table.length));
  const safeEnd = Math.max(safeStart, Math.min(rawEnd, table.length));
  const startPos = offsetToPosition(table, safeStart);
  const endPos = offsetToPosition(table, safeEnd);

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

function extractRangeFromSpan(
  span: unknown,
  table: LineOffsetTable,
  editorQuery: string,
  executedQuery?: string,
): LqlMonacoRange | null {
  if (!span) return null;

  // Tuple form: [start, end]
  if (
    Array.isArray(span) &&
    span.length >= 2 &&
    typeof span[0] === "number" &&
    typeof span[1] === "number"
  ) {
    const start = adjustSpanOffsetForInjectedPrefix(span[0], editorQuery, executedQuery);
    const end = adjustSpanOffsetForInjectedPrefix(span[1], editorQuery, executedQuery);
    return offsetsToRange(table, start, end);
  }

  if (typeof span !== "object") return null;
  const record = span as Record<string, unknown>;

  // Byte/character offset form: { start: number, end: number }
  if (typeof record.start === "number" && typeof record.end === "number") {
    const start = adjustSpanOffsetForInjectedPrefix(record.start, editorQuery, executedQuery);
    const end = adjustSpanOffsetForInjectedPrefix(record.end, editorQuery, executedQuery);
    return offsetsToRange(table, start, end);
  }

  // Line/column form: { start_line, start_col, end_line, end_col } or { line, column }
  const startLine =
    typeof record.start_line === "number"
      ? record.start_line
      : typeof record.line === "number"
      ? record.line
      : null;
  const startCol =
    typeof record.start_col === "number"
      ? record.start_col
      : typeof record.column === "number"
      ? record.column
      : 1;

  if (startLine !== null && startLine >= 1) {
    const endLine =
      typeof record.end_line === "number" && record.end_line >= startLine
        ? record.end_line
        : startLine;
    const endCol =
      typeof record.end_col === "number"
        ? record.end_col
        : typeof record.end_column === "number"
        ? record.end_column
        : startCol + 1;
    return {
      startLineNumber: startLine,
      startColumn: Math.max(1, startCol),
      endLineNumber: endLine,
      endColumn: endLine === startLine ? Math.max(startCol + 1, endCol) : Math.max(1, endCol),
    };
  }

  return null;
}

/**
 * Convert backend `LqlDiagnostic[]` into Monaco `IMarkerData[]` using
 * `primary_span` offsets (or falling back to line 1 column 1..end when no span
 * is supplied).
 */
export function mapLqlDiagnosticsToMarkers(
  query: string,
  diagnostics: readonly LqlDiagnostic[],
  options: {
    executedQuery?: string;
    markerSeverity?: typeof MonacoType.MarkerSeverity;
  } = {},
): MonacoType.editor.IMarkerData[] {
  if (!diagnostics.length) return [];
  const table = buildLineOffsetTable(query);
  const firstLineEnd = (query.split("\n")[0]?.length ?? 0) + 1;
  const severityEnum: MarkerSeverityEnum = options.markerSeverity ?? DEFAULT_MARKER_SEVERITY;

  return diagnostics.map((diag) => {
    const range =
      extractRangeFromSpan(diag.primary_span, table, query, options.executedQuery) ?? {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: Math.max(2, firstLineEnd),
      };

    return {
      severity: resolveMarkerSeverity(diag.severity, severityEnum),
      message: diag.code ? `[${diag.code}] ${diag.message}` : diag.message,
      code: diag.code,
      source: "LQL",
      ...range,
    };
  });
}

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
  const normalized = normalizeDiagnosticSeverity(severity);
  if (normalized === "warning") return severityEnum.Warning;
  if (normalized === "info") return severityEnum.Info;
  return severityEnum.Error;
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
