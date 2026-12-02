// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { TraceSpan } from "@/lib/traces/trace-builder";

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: (traceId: string) => ({
    isLoading: false,
    isError: false,
    data: {
      rows: traceId
        ? [{ span_id: `span-${traceId}`, event_id: `event-${traceId}`, trace_id: traceId, timestamp: "2025-01-01T00:00:00Z", service: "api", duration_ms: 10 }]
        : [],
    },
  }),
  useQueryEvents: () => ({ data: { rows: [] } }),
}));
vi.mock("@/components/traces/TraceWaterfall", () => ({
  TraceWaterfall: ({
    traceTree,
    onSelectSpan,
  }: {
    traceTree: { all_spans: TraceSpan[] };
    onSelectSpan: (span: TraceSpan) => void;
  }) => (
    <button onClick={() => onSelectSpan(traceTree.all_spans[0])}>Select current span</button>
  ),
}));
vi.mock("@/components/traces/SpanDetailPanel", () => ({
  SpanDetailPanel: ({ span, open }: { span: TraceSpan | null; open: boolean }) =>
    open ? <output data-testid="inspector">{span?.trace_id}</output> : null,
}));

import TracesPage from "@/pages/traces";

afterEach(cleanup);

it("clears the previous span when searching for another trace", () => {
  render(
    <MemoryRouter initialEntries={["/traces?trace_id=A"]}>
      <TracesPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Select current span"));
  expect(screen.getByTestId("inspector").textContent).toBe("A");

  fireEvent.change(screen.getByPlaceholderText("Search by Trace ID (e.g. tr_8f9a2e...)"), {
    target: { value: "B" },
  });
  fireEvent.click(screen.getByText("Lookup Trace"));

  expect(screen.queryByTestId("inspector")).toBeNull();
});
