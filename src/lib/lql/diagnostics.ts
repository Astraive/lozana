import type * as MonacoType from "monaco-editor";
import type { LqlDiagnostic, LqlSpan } from "@/lib/api/events";
import { isLqlIdentifier } from "@/lib/lql/query-contract";
import type { LozaEvent } from "@/types/event";

export const LQL_MARKER_OWNER = "lql";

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

export interface ResolvedLqlDiagnostic {
  diagnostic: LqlDiagnostic;
  range: MonacoRange;
  severity: "error" | "warning" | "info";
  formattedMessage: string;
}

function isSpan(value: unknown): value is LqlSpan {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as LqlSpan).start === "number" &&
    Number.isFinite((value as LqlSpan).start) &&
    typeof (value as LqlSpan).end === "number" &&
    Number.isFinite((value as LqlSpan).end)
  );
}

/**
 * Convert a UTF-8 byte offset from `lql` into a 1-based Monaco line and
 * UTF-16 column position.
 *
 * Offsets that land inside a multi-byte UTF-8 sequence snap cleanly to the
 * start of that character, and offsets past the end clamp to the end of the
 * document.
 */
export function utf8ByteOffsetToMonacoPosition(
  source: string,
  byteOffset: number
): MonacoPosition {
  const target = Math.max(0, Math.trunc(byteOffset));
  let currentByte = 0;
  let lineNumber = 1;
  let column = 1;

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

    if (target <= currentByte || target < currentByte + utf8Len) {
      return { lineNumber, column };
    }

    if (codePoint === 0x0a) {
      lineNumber += 1;
      column = 1;
    } else {
      column += utf16Len;
    }

    currentByte += utf8Len;
    utf16Index += utf16Len;
  }

  return { lineNumber, column };
}

/**
 * Convert an `LqlDiagnostic` into a 1-based Monaco range.
 *
 * Diagnostics without a `primary_span` (such as unexpected EOF) are anchored
 * at the end of the query so the squiggle and cursor jump target stay useful.
 */
export function diagnosticToMonacoRange(
  source: string,
  diagnostic: LqlDiagnostic
): MonacoRange {
  if (isSpan(diagnostic.primary_span)) {
    const startByte = Math.max(0, diagnostic.primary_span.start);
    const endByte = Math.max(startByte, diagnostic.primary_span.end);
    const start = utf8ByteOffsetToMonacoPosition(source, startByte);
    const end = utf8ByteOffsetToMonacoPosition(source, endByte);

    if (end.lineNumber === start.lineNumber && end.column <= start.column) {
      return {
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: start.lineNumber,
        endColumn: start.column + 1,
      };
    }

    return {
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column,
    };
  }

  const endOfDoc = utf8ByteOffsetToMonacoPosition(source, Number.MAX_SAFE_INTEGER);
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
  diagnostics: LqlDiagnostic[]
): ResolvedLqlDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    diagnostic,
    range: diagnosticToMonacoRange(source, diagnostic),
    severity: normalizeDiagnosticSeverity(diagnostic.severity),
    formattedMessage: formatDiagnosticMessage(diagnostic),
  }));
}

export function diagnosticsToMonacoMarkers(
  source: string,
  diagnostics: LqlDiagnostic[],
  monaco: typeof MonacoType
): MonacoType.editor.IMarkerData[] {
  return resolveDiagnostics(source, diagnostics).map(
    ({ diagnostic, range, severity, formattedMessage }) => {
      const markerSeverity =
        severity === "warning"
          ? monaco.MarkerSeverity.Warning
          : severity === "info"
            ? monaco.MarkerSeverity.Info
            : monaco.MarkerSeverity.Error;

      return {
        severity: markerSeverity,
        source: LQL_MARKER_OWNER,
        code: diagnostic.code,
        message: formattedMessage,
        startLineNumber: range.startLineNumber,
        startColumn: range.startColumn,
        endLineNumber: range.endLineNumber,
        endColumn: range.endColumn,
      };
    }
  );
}

/**
 * Merge client-side WASM diagnostics with server-returned `/lql/query`
 * diagnostics, deduplicating identical spans and messages.
 */
export function mergeDiagnostics(
  clientDiagnostics: LqlDiagnostic[],
  serverDiagnostics: LqlDiagnostic[]
): LqlDiagnostic[] {
  const merged: LqlDiagnostic[] = [];
  const seen = new Set<string>();

  for (const diagnostic of [...clientDiagnostics, ...serverDiagnostics]) {
    const span = isSpan(diagnostic.primary_span)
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
