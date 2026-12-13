import type * as MonacoType from "monaco-editor";
import type { LqlDiagnostic } from "@/lib/api/events";

export const LQL_MARKER_OWNER = "lql-diagnostics";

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

const MARKER_SEVERITY = {
  Hint: 1,
  Info: 2,
  Warning: 4,
  Error: 8,
} as const;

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

function resolveSeverity(
  severity: string | undefined,
  monacoSeverity?: typeof MonacoType.MarkerSeverity,
): MonacoType.MarkerSeverity {
  const normalized = (severity ?? "error").toLowerCase();
  if (normalized === "warning" || normalized === "warn") {
    return (monacoSeverity?.Warning ?? MARKER_SEVERITY.Warning) as MonacoType.MarkerSeverity;
  }
  if (normalized === "info") {
    return (monacoSeverity?.Info ?? MARKER_SEVERITY.Info) as MonacoType.MarkerSeverity;
  }
  if (normalized === "hint") {
    return (monacoSeverity?.Hint ?? MARKER_SEVERITY.Hint) as MonacoType.MarkerSeverity;
  }
  return (monacoSeverity?.Error ?? MARKER_SEVERITY.Error) as MonacoType.MarkerSeverity;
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

interface ResolvedRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

function extractRangeFromSpan(
  span: unknown,
  table: LineOffsetTable,
  editorQuery: string,
  executedQuery?: string,
): ResolvedRange | null {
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

function offsetsToRange(
  table: LineOffsetTable,
  rawStart: number,
  rawEnd: number,
): ResolvedRange {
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

  return diagnostics.map((diag) => {
    const range =
      extractRangeFromSpan(diag.primary_span, table, query, options.executedQuery) ?? {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: Math.max(2, firstLineEnd),
      };

    return {
      severity: resolveSeverity(diag.severity, options.markerSeverity),
      message: diag.code ? `[${diag.code}] ${diag.message}` : diag.message,
      code: diag.code,
      source: "LQL",
      ...range,
    };
  });
}
