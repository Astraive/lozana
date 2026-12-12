import type * as MonacoType from "monaco-editor";
import type { LqlDiagnostic, LqlSpan } from "@/lib/api/events";

export interface MonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface MarkerSeverityMap {
  Error: MonacoType.MarkerSeverity;
  Warning: MonacoType.MarkerSeverity;
  Info: MonacoType.MarkerSeverity;
  Hint: MonacoType.MarkerSeverity;
}

const textEncoder = new TextEncoder();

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

/** Convert a 0-based UTF-16 code-unit offset to 1-based `{ lineNumber, column }`. */
function utf16OffsetToPosition(
  source: string,
  utf16Offset: number
): { lineNumber: number; column: number } {
  const clamped = Math.max(0, Math.min(utf16Offset, source.length));
  let lineNumber = 1;
  let lineStart = 0;

  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10 /* '\n' */) {
      lineNumber += 1;
      lineStart = i + 1;
    }
  }

  return {
    lineNumber,
    column: clamped - lineStart + 1,
  };
}

/**
 * Convert a half-open UTF-8 byte span `[start, end)` from the LQL compiler into
 * a 1-based UTF-16 Monaco range. Ensures non-empty width of at least 1 column
 * when the compiler reports a zero-width span so squiggles remain visible.
 */
export function utf8SpanToMonacoRange(source: string, span: LqlSpan): MonacoRange {
  const totalBytes = textEncoder.encode(source).length;
  const clampedStart = Math.max(0, Math.min(span.start, totalBytes));
  const clampedEnd = Math.max(clampedStart, Math.min(span.end, totalBytes));

  const startUtf16 = utf8ByteOffsetToUtf16Offset(source, clampedStart);
  let endUtf16 = utf8ByteOffsetToUtf16Offset(source, clampedEnd);

  if (endUtf16 <= startUtf16 && startUtf16 < source.length) {
    const cp = source.codePointAt(startUtf16)!;
    endUtf16 = Math.min(source.length, startUtf16 + (cp > 0xffff ? 2 : 1));
  }

  const startPos = utf16OffsetToPosition(source, startUtf16);
  const endPos = utf16OffsetToPosition(source, endUtf16);

  return {
    startLineNumber: startPos.lineNumber,
    startColumn: startPos.column,
    endLineNumber: endPos.lineNumber,
    endColumn: Math.max(endPos.column, startPos.lineNumber === endPos.lineNumber ? startPos.column + 1 : 1),
  };
}

/** Format a diagnostic span as a compact `"Ln X, Col Y"` badge label. */
export function formatDiagnosticLocation(source: string, span?: LqlSpan): string | null {
  if (!span || typeof span.start !== "number" || typeof span.end !== "number") {
    return null;
  }
  const range = utf8SpanToMonacoRange(source, span);
  return `Ln ${range.startLineNumber}, Col ${range.startColumn}`;
}

function mapSeverity(
  severity: string | undefined,
  severities: MarkerSeverityMap
): MonacoType.MarkerSeverity {
  switch ((severity ?? "error").toLowerCase()) {
    case "warning":
    case "warn":
      return severities.Warning;
    case "info":
      return severities.Info;
    case "hint":
      return severities.Hint;
    default:
      return severities.Error;
  }
}

/** Convert structured LQL compiler diagnostics into Monaco editor markers. */
export function diagnosticsToMonacoMarkers(
  source: string,
  diagnostics: LqlDiagnostic[],
  severities: MarkerSeverityMap
): MonacoType.editor.IMarkerData[] {
  return diagnostics.map((diag) => {
    const span = diag.primary_span ?? diag.labels?.[0]?.span;
    const range: MonacoRange = span
      ? utf8SpanToMonacoRange(source, span)
      : {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: Math.max(2, (source.split("\n")[0]?.length ?? 0) + 1),
        };

    const message = diag.code ? `${diag.code}: ${diag.message}` : diag.message;

    return {
      ...range,
      message,
      code: diag.code,
      severity: mapSeverity(diag.severity, severities),
      source: "LQL",
    };
  });
}
