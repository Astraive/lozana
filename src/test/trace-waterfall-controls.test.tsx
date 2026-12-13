// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildTraceTree } from "@/lib/traces/trace-builder";
import {
  TraceWaterfall,
  computeSpanBarGeometry,
} from "@/components/traces/TraceWaterfall";

afterEach(cleanup);

function createSampleTraceTree() {
  return buildTraceTree([
    {
      trace_id: "tr_demo",
      span_id: "sp_root",
      timestamp: "2025-01-01T00:00:00.000Z",
      service: "checkout-api",
      event: "POST /v1/checkout",
      route: "/v1/checkout",
      method: "POST",
      duration_ms: 400,
      level: "info",
      status_code: 200,
    },
    {
      trace_id: "tr_demo",
      span_id: "sp_auth",
      parent_span_id: "sp_root",
      timestamp: "2025-01-01T00:00:00.020Z",
      service: "auth-svc",
      event: "verify_token",
      duration_ms: 40,
      level: "info",
      status_code: 200,
      attrs: { "auth.provider": "oidc" },
    },
    {
      trace_id: "tr_demo",
      span_id: "sp_pay",
      parent_span_id: "sp_root",
      timestamp: "2025-01-01T00:00:00.100Z",
      service: "payments-svc",
      event: "POST /v1/payments/charge",
      route: "/v1/payments/charge",
      method: "POST",
      duration_ms: 280,
      level: "error",
      status_code: 502,
      error_type: "BadGatewayError",
      error_message: "Upstream 502",
      attrs: { "db.system": "postgresql", "peer.host": "stripe-gw" },
    },
  ]);
}

describe("TraceWaterfall filtering and timeline zoom", () => {
  it("filters spans by text across name, route, and attributes while preserving ancestor context", () => {
    const traceTree = createSampleTraceTree();
    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />);

    const searchInput = screen.getByLabelText("Filter spans");
    fireEvent.change(searchInput, { target: { value: "stripe-gw" } });

    expect(screen.getByTestId("span-match-count").textContent).toBe("1 / 3 matches");
    // Root is preserved as ancestor context
    expect(screen.getByTestId("span-row-sp_root").getAttribute("data-filter-state")).toBe("ancestor");
    // Matching child is highlighted as direct match
    expect(screen.getByTestId("span-row-sp_pay").getAttribute("data-filter-state")).toBe("match");
    // Unrelated sibling is hidden
    expect(screen.queryByTestId("span-row-sp_auth")).toBeNull();
  });

  it("filters to error spans when Errors Only is toggled", () => {
    const traceTree = createSampleTraceTree();
    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Errors Only" }));

    expect(screen.getByTestId("span-match-count").textContent).toBe("1 / 3 matches");
    expect(screen.getByTestId("span-row-sp_root")).toBeTruthy();
    expect(screen.getByTestId("span-row-sp_pay")).toBeTruthy();
    expect(screen.queryByTestId("span-row-sp_auth")).toBeNull();
  });

  it("filters spans when clicking service pills and clears cleanly", () => {
    const traceTree = createSampleTraceTree();
    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />);

    const authPill = screen.getByRole("button", { name: /auth-svc/i, pressed: false });
    fireEvent.click(authPill);

    expect(screen.getByTestId("span-match-count").textContent).toBe("1 / 3 matches");
    expect(screen.getByTestId("span-row-sp_auth")).toBeTruthy();
    expect(screen.getByTestId("span-row-sp_root")).toBeTruthy();
    expect(screen.queryByTestId("span-row-sp_pay")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByTestId("span-row-sp_pay")).toBeTruthy();
  });

  it("recalculates axis ticks and Gantt bar offsets on zoom in, zoom out, and reset", () => {
    const traceTree = createSampleTraceTree();
    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />);

    // Initial full window: 0ms .. 400ms
    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("0ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("400ms");

    // Zoom in halves the window centered at 200ms -> [100ms, 300ms]
    fireEvent.click(screen.getByRole("button", { name: "Zoom In" }));
    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("100ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("300ms");

    // sp_auth (20ms..60ms) is completely outside [100ms, 300ms] so its bar is hidden
    expect(screen.queryByTestId("span-bar-sp_auth")).toBeNull();
    // sp_pay (100ms..380ms) is clipped to [100ms, 300ms] -> left 0%, width 100%
    const payBar = screen.getByTestId("span-bar-sp_pay");
    expect(payBar.style.marginLeft).toBe("0%");
    expect(payBar.style.width).toBe("100%");

    // Reset zoom restores [0ms, 400ms]
    fireEvent.click(screen.getByRole("button", { name: "Reset Zoom" }));
    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("0ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("400ms");
    expect(screen.getByTestId("span-bar-sp_auth")).toBeTruthy();
  });

  it("supports drag-to-zoom on the timeline axis", () => {
    const traceTree = createSampleTraceTree();
    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={vi.fn()} />);

    const axis = screen.getByTestId("waterfall-timeline-axis");
    vi.spyOn(axis, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 400,
      top: 0,
      bottom: 28,
      width: 400,
      height: 28,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.mouseDown(axis, { button: 0, clientX: 100 });
    fireEvent.mouseMove(window, { clientX: 300 });
    fireEvent.mouseUp(window, { clientX: 300 });

    // Dragging 25%..75% of 400ms -> [100ms, 300ms]
    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("100ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("300ms");
  });

  it("computes accurate clipped span bar geometry", () => {
    expect(computeSpanBarGeometry(50, 100, 100, 200)).toEqual({
      visible: true,
      leftPercent: 0,
      widthPercent: 50,
      clippedStartMs: 100,
      clippedEndMs: 150,
    });
    expect(computeSpanBarGeometry(10, 20, 100, 200).visible).toBe(false);
  });
});
