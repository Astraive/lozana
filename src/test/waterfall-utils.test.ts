import { describe, expect, it } from "vitest";
import { buildTraceTree } from "@/lib/traces/trace-builder";
import {
  clampZoomWindow,
  filterTraceTree,
  flattenVisibleSpans,
  formatSpanDuration,
  getDurationLabelPlacement,
  getIndentedPaddingPx,
  getNextErrorSpan,
  zoomInWindow,
  zoomOutWindow,
} from "@/lib/traces/waterfall-utils";

const SAMPLE_EVENTS = [
  {
    trace_id: "tr_1",
    span_id: "root",
    timestamp: "2026-01-01T00:00:00.000Z",
    service: "api-gateway",
    event: "POST /v1/checkout",
    duration_ms: 400,
    level: "info",
  },
  {
    trace_id: "tr_1",
    span_id: "cart",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.010Z",
    service: "checkout-svc",
    event: "validate_cart",
    duration_ms: 8,
    level: "info",
  },
  {
    trace_id: "tr_1",
    span_id: "auth",
    parent_span_id: "root",
    timestamp: "2026-01-01T00:00:00.030Z",
    service: "payment-worker",
    event: "authorize_payment",
    duration_ms: 200,
    level: "info",
  },
  {
    trace_id: "tr_1",
    span_id: "stripe",
    parent_span_id: "auth",
    timestamp: "2026-01-01T00:00:00.050Z",
    service: "payment-worker",
    event: "stripe.charge.create",
    duration_ms: 140,
    level: "error",
    error_type: "PaymentGatewayTimeout",
    error_message: "Upstream timed out",
  },
  {
    trace_id: "tr_1",
    span_id: "db",
    parent_span_id: "auth",
    timestamp: "2026-01-01T00:00:00.200Z",
    service: "postgres-db",
    event: "INSERT payments",
    duration_ms: 3,
    level: "error",
    error_type: "ConstraintError",
  },
];

describe("waterfall-utils", () => {
  it("filters by search query while preserving ancestor hierarchy", () => {
    const tree = buildTraceTree(SAMPLE_EVENTS);
    const result = filterTraceTree(tree.root_spans, {
      searchQuery: "stripe",
      errorOnly: false,
      selectedServices: new Set(),
    });

    expect(result.hasActiveFilters).toBe(true);
    expect(Array.from(result.matchedIds)).toEqual(["stripe"]);
    expect(result.visibleIds.has("stripe")).toBe(true);
    expect(result.visibleIds.has("auth")).toBe(true);
    expect(result.visibleIds.has("root")).toBe(true);
    expect(result.visibleIds.has("cart")).toBe(false);
    expect(result.visibleIds.has("db")).toBe(false);
  });

  it("filters by multi-select services while preserving ancestor spans", () => {
    const tree = buildTraceTree(SAMPLE_EVENTS);
    const result = filterTraceTree(tree.root_spans, {
      searchQuery: "",
      errorOnly: false,
      selectedServices: new Set(["postgres-db", "checkout-svc"]),
    });

    expect(Array.from(result.matchedIds).sort()).toEqual(["cart", "db"]);
    expect(result.visibleIds.has("root")).toBe(true);
    expect(result.visibleIds.has("auth")).toBe(true);
    expect(result.visibleIds.has("stripe")).toBe(false);
  });

  it("flattens visible spans respecting collapsed subtrees", () => {
    const tree = buildTraceTree(SAMPLE_EVENTS);
    const allIds = new Set(tree.all_spans.map((s) => s.id));
    const collapsed = flattenVisibleSpans(tree.root_spans, { auth: true }, allIds);
    expect(collapsed.map((s) => s.id)).toEqual(["root", "cart", "auth"]);
  });

  it("cycles through error spans and wraps around", () => {
    const tree = buildTraceTree(SAMPLE_EVENTS);
    const first = getNextErrorSpan(tree.all_spans, null);
    expect(first?.id).toBe("stripe");
    const second = getNextErrorSpan(tree.all_spans, "stripe");
    expect(second?.id).toBe("db");
    const wrapped = getNextErrorSpan(tree.all_spans, "db");
    expect(wrapped?.id).toBe("stripe");
  });

  it("zooms in, zooms out, and resets cleanly", () => {
    const zoomed = zoomInWindow({ startMs: 0, endMs: 400 }, 400);
    expect(zoomed.startMs).toBe(100);
    expect(zoomed.endMs).toBe(300);

    const out = zoomOutWindow(zoomed, 400);
    expect(out).toBeNull();

    const deep = clampZoomWindow(150, 200, 400);
    const halfOut = zoomOutWindow(deep, 400);
    expect(halfOut).not.toBeNull();
    expect(halfOut!.endMs - halfOut!.startMs).toBeCloseTo(100, 1);
  });

  it("caps indentation depth so depth 8+ spans remain legible", () => {
    const d0 = getIndentedPaddingPx(0);
    const d5 = getIndentedPaddingPx(5);
    const d8 = getIndentedPaddingPx(8);
    const d12 = getIndentedPaddingPx(12);

    expect(d0).toBe(8);
    expect(d5).toBeGreaterThan(d0);
    expect(d8).toBeLessThanOrEqual(100);
    expect(d12).toBeLessThanOrEqual(100);
  });

  it("places duration labels outside narrow bars and inside wide bars", () => {
    expect(getDurationLabelPlacement(10, 40)).toBe("inside");
    expect(getDurationLabelPlacement(10, 4)).toBe("outside-right");
    expect(getDurationLabelPlacement(92, 4)).toBe("outside-left");
    expect(formatSpanDuration(0.4)).toBe("<1ms");
    expect(formatSpanDuration(3.2)).toBe("3.2ms");
    expect(formatSpanDuration(142)).toBe("142ms");
  });
});
