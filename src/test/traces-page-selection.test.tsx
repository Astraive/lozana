// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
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
  useQueryEvents: () => ({ data: { rows: [{ trace_id: "B", service: "api", max_duration_ms: 10 }] } }),
}));
vi.mock("@/components/traces/TraceWaterfall", () => ({
  TraceWaterfall: ({ traceTree, onSelectSpan }: { traceTree: { all_spans: TraceSpan[] }; onSelectSpan: (span: TraceSpan) => void }) => (
    <button onClick={() => onSelectSpan(traceTree.all_spans[0])}>Select current span</button>
  ),
}));
vi.mock("@/components/traces/SpanDetailPanel", () => ({
  SpanDetailPanel: ({ span, open }: { span: TraceSpan | null; open: boolean }) =>
    open ? <output data-testid="inspector">{span?.trace_id}</output> : null,
}));

import TracesPage from "@/pages/traces";
function ChangeTraceUrl() {
  const navigate = useNavigate();
  return <button onClick={() => navigate("/traces")}>Change trace URL</button>;
}


afterEach(cleanup);

it("clears the selected span when the effective trace changes", () => {
  render(
    <MemoryRouter initialEntries={["/traces?trace_id=A"]}>
      <ChangeTraceUrl />
      <TracesPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Select current span"));
  expect(screen.getByTestId("inspector").textContent).toBe("A");
  fireEvent.click(screen.getByText("Change trace URL"));
  expect(screen.queryByTestId("inspector")).toBeNull();
  fireEvent.click(screen.getByText("B…"));
  expect(screen.queryByTestId("inspector")).toBeNull();
  expect(screen.getByText("Select current span")).toBeTruthy();
});
