// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildTraceTree } from "@/lib/traces/trace-builder";
import { TraceWaterfall } from "@/components/traces/TraceWaterfall";

const MULTI_SERVICE_EVENTS = [
  {
    trace_id: "tr_checkout_42",
    span_id: "root",
    timestamp: "2026-01-01T00:00:00.000Z",
    service: "api-gateway",
    event: "POST /v1/checkout",
    duration_ms: 400,
    level: "info",
    status_code: 502,
  },
  {
    trace_id: "tr_checkout_42",
    span_id: "cart",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.010Z",
    service: "checkout-svc",
    event: "validate_cart",
    duration_ms: 8,
    level: "info",
  },
  {
    trace_id: "tr_checkout_42",
    span_id: "auth",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.040Z",
    service: "payment-worker",
    event: "authorize_payment",
    duration_ms: 220,
    level: "info",
  },
  {
    trace_id: "tr_checkout_42",
    span_id: "stripe",
    parent_span_id: "auth",
    timestamp: "2026-01-01T00:00:00.080Z",
    service: "payment-worker",
    event: "stripe.charge.create",
    duration_ms: 140,
    level: "error",
    status_code: 502,
    error_type: "PaymentGatewayTimeout",
    error_message: "Upstream Stripe timed out",
  },
  {
    trace_id: "tr_checkout_42",
    span_id: "db",
    parent_span_id: "auth",
    timestamp: "2026-01-01T00:00:00.240Z",
    service: "postgres-db",
    event: "INSERT payments",
    duration_ms: 3,
    level: "error",
    error_type: "DeadlockError",
  },
];

afterEach(cleanup);

describe("TraceWaterfall triage toolbar, filtering, zoom, and layout", () => {
  it("filters rows by search query, preserves ancestors, shows match count, and restores on clear", () => {
    const tree = buildTraceTree(MULTI_SERVICE_EVENTS);
    render(<TraceWaterfall traceTree={tree} onSelectSpan={vi.fn()} />);

    const searchInput = screen.getByLabelText("Filter spans");
    fireEvent.change(searchInput, { target: { value: "stripe" } });

    expect(screen.getByTestId("span-match-count").textContent).toContain("1 / 5 matches");
    expect(screen.getByText("stripe.charge.create")).toBeTruthy();
    // Ancestors preserved
    expect(screen.getByText("authorize_payment")).toBeTruthy();
    expect(screen.getByText("POST /v1/checkout")).toBeTruthy();
    // Non-matching sibling hidden
    expect(screen.queryByText("validate_cart")).toBeNull();

    fireEvent.click(screen.getByLabelText("Clear span search"));
    expect(screen.queryByTestId("span-match-count")).toBeNull();
    expect(screen.getByText("validate_cart")).toBeTruthy();
  });

  it("toggles error-only filtering and jumps to next error span", () => {
    const tree = buildTraceTree(MULTI_SERVICE_EVENTS);
    const onSelectSpan = vi.fn();
    const { rerender } = render(
      <TraceWaterfall traceTree={tree} onSelectSpan={onSelectSpan} />
    );

    const errorToggle = screen.getByRole("button", { name: /2 errors/i });
    fireEvent.click(errorToggle);
    expect(errorToggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("stripe.charge.create")).toBeTruthy();
    expect(screen.getByText("INSERT payments")).toBeTruthy();
    expect(screen.queryByText("validate_cart")).toBeNull();

    // Jump to first error
    const nextErrorBtn = screen.getByRole("button", { name: /Next Error/i });
    fireEvent.click(nextErrorBtn);
    expect(onSelectSpan).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "stripe" })
    );

    // Rerender with stripe selected and jump to second error
    rerender(
      <TraceWaterfall
        traceTree={tree}
        selectedSpanId="stripe"
        onSelectSpan={onSelectSpan}
      />
    );
    fireEvent.click(nextErrorBtn);
    expect(onSelectSpan).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "db" })
    );
  });

  it("supports multi-select service filter pills without breaking hierarchy", () => {
    const tree = buildTraceTree(MULTI_SERVICE_EVENTS);
    render(<TraceWaterfall traceTree={tree} onSelectSpan={vi.fn()} />);

    const dbPill = screen.getByRole("button", { name: /postgres-db/i });
    fireEvent.click(dbPill);
    expect(dbPill.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("INSERT payments")).toBeTruthy();
    expect(screen.getByText("authorize_payment")).toBeTruthy();
    expect(screen.getByText("POST /v1/checkout")).toBeTruthy();
    expect(screen.queryByText("validate_cart")).toBeNull();

    const checkoutPill = screen.getByRole("button", { name: /checkout-svc/i });
    fireEvent.click(checkoutPill);
    expect(checkoutPill.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("validate_cart")).toBeTruthy();
    expect(screen.getByText("INSERT payments")).toBeTruthy();
  });

  it("supports axis click-and-drag zoom brushing and reset zoom", () => {
    const tree = buildTraceTree(MULTI_SERVICE_EVENTS);
    render(<TraceWaterfall traceTree={tree} onSelectSpan={vi.fn()} />);

    const axis = screen.getByTestId("waterfall-timeline-axis");
    vi.spyOn(axis, "getBoundingClientRect").mockReturnValue({
      left: 100,
      right: 500,
      width: 400,
      top: 0,
      bottom: 32,
      height: 32,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });

    // Drag from 25% (200px) to 75% (400px) -> 100ms to 300ms of 400ms total
    fireEvent.mouseDown(axis, { button: 0, clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 400 });
    expect(screen.getByTestId("timeline-brush-selection")).toBeTruthy();
    fireEvent.mouseUp(window, { clientX: 400 });

    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("100ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("300ms");

    const resetBtn = screen.getByRole("button", { name: /Reset Zoom/i });
    fireEvent.click(resetBtn);
    expect(screen.getByTestId("timeline-tick-0").textContent).toBe("0ms");
    expect(screen.getByTestId("timeline-tick-4").textContent).toBe("400ms");
  });

  it("resizes columns via divider drag and renders narrow sub-10ms durations outside bars", () => {
    const tree = buildTraceTree(MULTI_SERVICE_EVENTS);
    const { container } = render(
      <TraceWaterfall traceTree={tree} onSelectSpan={vi.fn()} />
    );

    const rootContainer = container.firstElementChild as HTMLElement;
    vi.spyOn(rootContainer, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 1000,
      width: 1000,
      top: 0,
      bottom: 600,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const divider = screen.getByRole("separator", {
      name: /Resize hierarchy and timeline columns/i,
    });
    fireEvent.mouseDown(divider, { clientX: 440 });
    fireEvent.mouseMove(window, { clientX: 560 });
    fireEvent.mouseUp(window, { clientX: 560 });

    expect(divider.getAttribute("aria-valuenow")).toBe("56");

    // 3ms and 8ms spans in a 400ms trace are narrow (<18%) -> rendered outside the bar
    const outsideLabels = container.querySelectorAll(
      '[data-duration-placement^="outside-"]'
    );
    const outsideTexts = Array.from(outsideLabels).map((el) => el.textContent);
    expect(outsideTexts).toContain("3ms");
    expect(outsideTexts).toContain("8ms");
  });
});
