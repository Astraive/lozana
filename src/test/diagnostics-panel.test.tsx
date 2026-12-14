// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { DiagnosticsPanel } from "@/components/lql/DiagnosticsPanel";

afterEach(() => {
  cleanup();
});

describe("DiagnosticsPanel", () => {
  it("renders error code badges, Ln/Col jump links, and invokes onJumpToRange on click", () => {
    const query =
      'from events | where attrs.region = "us-east"\n| summarize count() by servce | limit 100';
    const start = query.indexOf("servce");
    const onJumpToRange = vi.fn();

    render(
      <DiagnosticsPanel
        sourceQuery={query}
        onJumpToRange={onJumpToRange}
        errorDisplay={{
          title: "LQL Diagnostic Errors",
          messages: ["unknown field 'servce'"],
          diagnostics: [
            {
              code: "LQL102",
              severity: "error",
              message: "unknown field 'servce'",
              primary_span: { start, end: start + "servce".length },
            },
          ],
        }}
      />
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("LQL Diagnostic Errors (1)")).toBeTruthy();
    expect(screen.getByText("Jump to error")).toBeTruthy();
    expect(screen.getByText("LQL102")).toBeTruthy();
    expect(screen.getByText("Ln 2, Col 24")).toBeTruthy();
    expect(screen.getByText("unknown field 'servce'")).toBeTruthy();

    fireEvent.click(screen.getByRole("button"));
    expect(onJumpToRange).toHaveBeenCalledWith({
      startLineNumber: 2,
      startColumn: 24,
      endLineNumber: 2,
      endColumn: 30,
    });
  });

  it("renders fallback messages when no structured diagnostics are available", () => {
    render(
      <DiagnosticsPanel
        sourceQuery="from events"
        errorDisplay={{
          title: "Query failed",
          messages: ["Failed to fetch"],
        }}
      />
    );

    expect(screen.getByText("Query failed")).toBeTruthy();
    expect(screen.getByText("Failed to fetch")).toBeTruthy();
    expect(screen.queryByText("Jump to error")).toBeNull();
  });
});
