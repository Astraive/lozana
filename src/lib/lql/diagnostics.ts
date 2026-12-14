import type * as MonacoType from "monaco-editor";
import type { LqlDiagnostic, LqlSpan } from "@/lib/api/events";

export const LQL_MARKER_OWNER = "lql-diagnostics";

export interface LqlMonacoPosition {
  lineNumber: number;
  column: number;
}

export interface LqlMonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export type MonacoRange = LqlMonacoRange;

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
 * Convert a 0-based UTF-8 byte offset in `source` to a 1-based Monaco line
 * number and 1-based UTF-16 code-unit column. Mid-character byte offsets clamp
 * to the start of the enclosing code point, and out-of-range offsets clamp to
 * the bounds of `source`.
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
    range.startColumn === range.endColumn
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
 * Map server `LqlDiagnostic` entries (`primary_span` and `labels`) to Monaco
 * `IMarkerData` objects suitable for `monaco.editor.setModelMarkers`.
 */
export function diagnosticsToMonacoMarkers(
  source: string,
  diagnostics: LqlDiagnostic[],
  severityEnum: MarkerSeverityEnum = DEFAULT_MARKER_SEVERITY,
  byteOffsetDelta = 0
): MonacoType.editor.IMarkerData[] {
  const markers: MonacoType.editor.IMarkerData[] = [];

  for (const diagnostic of diagnostics) {
    const primarySeverity = resolveSeverity(diagnostic.severity, severityEnum);
    const hasPrimary = isValidSpan(diagnostic.primary_span);

    if (hasPrimary && diagnostic.primary_span) {
      const range = ensureVisibleRange(
        spanToMonacoRange(source, diagnostic.primary_span, byteOffsetDelta)
      );
      markers.push({
        severity: primarySeverity,
        source: "lql",
        code: diagnostic.code,
        message: diagnostic.message,
        ...range,
      });
    }

    if (Array.isArray(diagnostic.labels)) {
      for (const label of diagnostic.labels) {
        if (!label || !isValidSpan(label.span)) continue;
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
          source: "lql",
          code: diagnostic.code,
          message: label.message || diagnostic.message,
          ...range,
        });
      }
    }
  }

  return markers;
}
