// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const SAMPLE_ROWS = [
  {
    trace_id: "tr_triage_1",
    span_id: "root",
    timestamp: "2026-01-01T00:00:00.000Z",
    service: "api-gateway",
    event: "POST /v1/checkout",
    duration_ms: 400,
    level: "info",
  },
  {
    trace_id: "tr_triage_1",
    span_id: "cart",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.010Z",
    service: "checkout-svc",
    event: "validate_cart",
    duration_ms: 8,
    level: "info",
  },
  {
    trace_id: "tr_triage_1",
    span_id: "stripe",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.080Z",
    service: "payment-worker",
    event: "stripe.charge.create",
    duration_ms: 140,
    level: "error",
    status_code: 502,
    error_type: "PaymentGatewayTimeout",
    error_message: "Upstream Stripe timed out after 140ms",
    error_stack: "PaymentGatewayTimeout: timeout\n  at stripe.ts:84:11",
  },
];

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: (traceId: string) => ({
    isLoading: false,
    isError: false,
    data: {
      rows: traceId === "tr_triage_1" ? SAMPLE_ROWS : [],
    },
  }),
  useQueryEvents: () => ({ data: { rows: [] } }),
}));

import TracesPage from "@/pages/traces";

function mockDesktopMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("TracesPage docked split-pane inspector and keyboard navigation", () => {
  beforeEach(() => {
    document.body.style.overflow = "";
    mockDesktopMatchMedia(true);
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("opens SpanDetailPanel in a docked pane without modal backdrop or scroll lock", () => {
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_triage_1"]}>
        <TracesPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText("POST /v1/checkout"));

    const panel = screen.getByTestId("span-detail-panel");
    expect(panel.getAttribute("data-inspector-mode")).toBe("docked");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).not.toBe("hidden");

    // Waterfall stays interactive: clicking another span updates the docked inspector
    fireEvent.click(screen.getByText("validate_cart"));
    expect(screen.getByTestId("span-position-label").textContent).toBe("2 / 3");
  });

  it("steps through spans with j/k/ArrowDown/ArrowUp and auto-selects Error tab on failing spans", () => {
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_triage_1"]}>
        <TracesPage />
      </MemoryRouter>
    );

    // j selects first span (healthy -> Overview tab)
    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("1 / 3");
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");

    // ArrowDown -> second span
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("2 / 3");

    // j -> third span (error -> Error tab auto-selected!)
    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("3 / 3");
    expect(screen.getByRole("tab", { name: "Error" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("PaymentGatewayTimeout")).toBeTruthy();

    // k -> back to second span (Overview tab)
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("2 / 3");
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");

    // Prev/Next buttons in inspector header also step spans
    fireEvent.click(screen.getByLabelText("Next span"));
    expect(screen.getByTestId("span-position-label").textContent).toBe("3 / 3");
    fireEvent.click(screen.getByLabelText("Previous span"));
    expect(screen.getByTestId("span-position-label").textContent).toBe("2 / 3");
  });

  it("supports e to jump to next error, ArrowLeft/ArrowRight collapse/expand, / focus search, and Escape", () => {
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_triage_1"]}>
        <TracesPage />
      </MemoryRouter>
    );

    // Press e -> jumps directly to failing span and opens Error tab
    fireEvent.keyDown(window, { key: "e" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("3 / 3");
    expect(screen.getByRole("tab", { name: "Error" }).getAttribute("aria-selected")).toBe("true");

    // Press Escape -> closes docked inspector
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("span-detail-panel")).toBeNull();

    // Select root span and press ArrowLeft to collapse children, ArrowRight to expand
    fireEvent.click(screen.getByText("POST /v1/checkout"));
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.queryByText("validate_cart")).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("validate_cart")).toBeTruthy();

    // Press / -> focuses waterfall search input
    fireEvent.keyDown(window, { key: "/" });
    const searchInput = screen.getByLabelText("Search spans");
    expect(document.activeElement).toBe(searchInput);

    // Typing j/e while focused in an input does NOT hijack selection
    fireEvent.keyDown(searchInput, { key: "e" });
    expect(screen.getByTestId("span-position-label").textContent).toBe("1 / 3");
  });

  it("falls back to dismissible Sheet drawer on narrow viewports", () => {
    mockDesktopMatchMedia(false);

    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_triage_1"]}>
        <TracesPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText("POST /v1/checkout"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("span-detail-panel").getAttribute("data-inspector-mode")).toBe(
      "drawer"
    );
  });
});
