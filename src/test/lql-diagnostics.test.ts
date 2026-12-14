import { describe, expect, it } from "vitest";
import {
  DEFAULT_MARKER_SEVERITY,
  computeLeadingTrimByteOffset,
  diagnosticPrimaryRange,
  diagnosticsToMonacoMarkers,
  spanToMonacoRange,
  utf8ByteOffsetToLineColumn,
} from "@/lib/lql/diagnostics";
import type { LqlDiagnostic } from "@/lib/api/events";

describe("LQL UTF-8 byte to Monaco UTF-16 range conversion", () => {
  it("converts single-line and multi-line ASCII byte offsets to 1-based line and column", () => {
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
