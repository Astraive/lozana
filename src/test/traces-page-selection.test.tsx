// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import type { TraceSpan, TraceTree } from "@/lib/traces/trace-builder";

const rowsByTraceId: Record<string, Array<Record<string, unknown>>> = {
  A: [
    {
      span_id: "span-A",
      event_id: "event-A",
      trace_id: "A",
      timestamp: "2025-01-01T00:00:00Z",
      service: "api",
      duration_ms: 10,
    },
  ],
  B: [
    {
      span_id: "span-B",
      event_id: "event-B",
      trace_id: "B",
      timestamp: "2025-01-01T00:00:00Z",
      service: "api",
      duration_ms: 10,
    },
  ],
};
const emptyRows: Array<Record<string, unknown>> = [];

const capturedProps: Array<{
  traceTree: TraceTree;
  onSelectSpan: (span: TraceSpan) => void;
}> = [];

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: (traceId: string) => ({
    isLoading: false,
    isError: false,
    data: {
      rows: traceId ? rowsByTraceId[traceId] ?? emptyRows : emptyRows,
    },
  }),
  useQueryEvents: () => ({ data: { rows: [{ trace_id: "B", service: "api", max_duration_ms: 10 }] } }),
}));
vi.mock("@/components/traces/TraceWaterfall", () => ({
  TraceWaterfall: ({
    traceTree,
    onSelectSpan,
  }: {
    traceTree: TraceTree;
    onSelectSpan: (span: TraceSpan) => void;
  }) => {
    capturedProps.push({ traceTree, onSelectSpan });
    return <button onClick={() => onSelectSpan(traceTree.all_spans[0])}>Select current span</button>;
  },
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


afterEach(() => {
  capturedProps.length = 0;
  cleanup();
});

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

it("memoizes traceTree and keeps onSelectSpan stable across span selections", () => {
  render(
    <MemoryRouter initialEntries={["/traces?trace_id=A"]}>
      <TracesPage />
    </MemoryRouter>,
  );

  expect(capturedProps.length).toBe(1);
  const initialTree = capturedProps[0].traceTree;
  const initialHandler = capturedProps[0].onSelectSpan;

  fireEvent.click(screen.getByText("Select current span"));
  expect(screen.getByTestId("inspector").textContent).toBe("A");
  expect(capturedProps.length).toBe(2);
  expect(capturedProps[1].traceTree).toBe(initialTree);
  expect(capturedProps[1].onSelectSpan).toBe(initialHandler);
});
