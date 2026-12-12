import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  utf8ByteOffsetToUtf16Offset,
  utf8SpanToMonacoRange,
  formatDiagnosticLocation,
  diagnosticsToMonacoMarkers,
} from "@/lib/lql/diagnostics";
import { checkLqlQuery, type LqlDiagnostic } from "@/lib/api/events";
import { useAppStore } from "@/stores/app.store";

const MOCK_SEVERITIES = {
  Error: 8,
  Warning: 4,
  Info: 2,
  Hint: 1,
} as const;

describe("UTF-8 byte span to 1-based UTF-16 Monaco range conversion", () => {
  it("converts ASCII == span to exact 1-based line and column range", () => {
    const query = 'from events | where service == "api"';
    const startByte = new TextEncoder().encode('from events | where service ').length; // 28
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

  it("converts LqlDiagnostic entries into Monaco IMarkerData with severity and code", () => {
    const query = 'from events | where service == "api"';
    const diagnostics: LqlDiagnostic[] = [
      {
        code: "LQL003",
        severity: "error",
        message: "unexpected token '==' at position 28, expected expression",
        primary_span: { start: 28, end: 30 },
        labels: [],
      },
    ];

    const markers = diagnosticsToMonacoMarkers(query, diagnostics, MOCK_SEVERITIES);
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      startLineNumber: 1,
      startColumn: 29,
      endLineNumber: 1,
      endColumn: 31,
      code: "LQL003",
      severity: MOCK_SEVERITIES.Error,
      source: "LQL",
    });
    expect(markers[0].message).toContain("LQL003");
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

    const promise = checkLqlQuery("from events | where service = \"api\"", {
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toThrow(/Aborted/i);
    expect(capturedSignal?.aborted).toBe(true);
  });
});
