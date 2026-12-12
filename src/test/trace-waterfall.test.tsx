// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TraceWaterfall } from "@/components/traces/TraceWaterfall";
import { buildTraceTree, type TraceSpan, type TraceTree } from "@/lib/traces/trace-builder";

afterEach(cleanup);

function buildLargeTrace(count: number, traceId = "trace-large"): TraceTree {
  const events = Array.from({ length: count }, (_, index) => ({
    trace_id: traceId,
    span_id: `span-${index}`,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, index * 10)).toISOString(),
    service: `svc-${index % 3}`,
    event: `operation.${index}`,
    duration_ms: 15,
  }));
  return buildTraceTree(events);
}

describe("TraceWaterfall virtualization and collapse state", () => {
  it("virtualizes large traces and still renders initial rows when clientHeight is 0", () => {
    const traceTree = buildLargeTrace(200);
    const { container } = render(
      <TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />,
    );

    const renderedRows = container.querySelectorAll("[data-span-id]");
    // Default viewport fallback (600px / 40px = 15) + 2 * overscan (20) = 35 rows
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(60);
    expect(screen.getByText("operation.0")).toBeTruthy();
    expect(screen.queryByText("operation.199")).toBeNull();

    // Scrolling updates the rendered window to include later spans
    const scrollContainer = screen.getByTestId("trace-waterfall-scroll");
    Object.defineProperty(scrollContainer, "scrollTop", {
      value: 150 * 40,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(scrollContainer);

    expect(screen.getByText("operation.150")).toBeTruthy();
    expect(screen.queryByText("operation.0")).toBeNull();
  });

  it("resets collapsedSpans when traceTree.trace_id changes", () => {
    const makeParentChildTrace = (traceId: string, childName: string) =>
      buildTraceTree([
        {
          trace_id: traceId,
          span_id: "shared-root",
          timestamp: "2026-01-01T00:00:00.000Z",
          service: "api",
          event: "root.op",
          duration_ms: 100,
        },
        {
          trace_id: traceId,
          span_id: "shared-child",
          parent_span_id: "shared-root",
          timestamp: "2026-01-01T00:00:00.010Z",
          service: "db",
          event: childName,
          duration_ms: 50,
        },
      ]);

    const traceA = makeParentChildTrace("trace-A", "child.in.A");
    const traceB = makeParentChildTrace("trace-B", "child.in.B");

    const { rerender } = render(
      <TraceWaterfall traceTree={traceA} onSelectSpan={vi.fn()} />,
    );

    expect(screen.getByText("child.in.A")).toBeTruthy();

    // Collapse the root span in trace A
    fireEvent.click(screen.getByText("Collapse All"));
    expect(screen.queryByText("child.in.A")).toBeNull();

    // Switching to trace B with the same span IDs must reset collapsed state
    rerender(<TraceWaterfall traceTree={traceB} onSelectSpan={vi.fn()} />);
    expect(screen.getByText("child.in.B")).toBeTruthy();
  });

  it("guards against cyclic span graphs passed directly into TraceWaterfall", () => {
    const spanA: TraceSpan = {
      id: "cycle-a",
      span_id: "cycle-a",
      trace_id: "trace-cyclic-ui",
      name: "cycle.a",
      service: "svc",
      level: "info",
      kind: "span",
      outcome: "success",
      timestamp: "2026-01-01T00:00:00Z",
      duration_ms: 20,
      start_offset_ms: 0,
      depth: 0,
      children: [],
      checkpoints: [],
      process: [],
    };
    const spanB: TraceSpan = {
      ...spanA,
      id: "cycle-b",
      span_id: "cycle-b",
      name: "cycle.b",
      depth: 1,
      children: [spanA],
    };
    spanA.children = [spanB];

    const cyclicTree: TraceTree = {
      trace_id: "trace-cyclic-ui",
      root_spans: [spanA],
      all_spans: [spanA, spanB],
      total_duration_ms: 20,
      span_count: 2,
      service_count: 1,
      error_count: 0,
      services: [{ service: "svc", span_count: 2, duration_ms: 40, color: "#3b82f6" }],
      critical_path_ids: ["cycle-a", "cycle-b"],
    };

    const { container } = render(
      <TraceWaterfall traceTree={cyclicTree} onSelectSpan={vi.fn()} />,
    );

    const renderedRows = container.querySelectorAll("[data-span-id]");
    expect(renderedRows.length).toBe(2);
    expect(screen.getByText("cycle.a")).toBeTruthy();
    expect(screen.getByText("cycle.b")).toBeTruthy();
  });
});
