// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleEvent = {
  event_id: "evt_9f8a2c1d4b",
  trace_id: "tr_4a7e91c0b2e8",
  span_id: "sp_1234",
  service: "checkout-api",
  level: "error",
  event: "http.request",
  timestamp: "2026-12-11T14:22:07.118Z",
  duration_ms: 1240,
  status_code: 500,
  environment: "prod-us-east-1",
  region: "us-east-1",
  host: "ip-10-0-1-42",
  route: "/v1/checkout",
  method: "POST",
  attrs: {
    customer_tier: "enterprise",
    retry_count: 3,
    nested: { ignore: true },
  },
};

describe("EventDetailDrawer", () => {
  it("renders docked mode inline without modal dialog or scroll lock", () => {
    const onOpenChange = vi.fn();
    render(
      <EventDetailDrawer
        event={sampleEvent}
        open={true}
        onOpenChange={onOpenChange}
        mode="docked"
        currentIndex={2}
        totalCount={100}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByTestId("docked-event-inspector")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("3 of 100")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close Inspector" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders modal sheet mode by default", () => {
    render(
      <EventDetailDrawer
        event={sampleEvent}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByTestId("docked-event-inspector")).toBeNull();
  });

  it("steps with Prev/Next buttons and keyboard shortcuts, ignoring editable targets and Monaco", () => {
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <div>
        <input aria-label="Search input" />
        <div className="monaco-editor">
          <textarea aria-label="Monaco input" />
        </div>
        <EventDetailDrawer
          event={sampleEvent}
          open={true}
          onOpenChange={onOpenChange}
          mode="docked"
          currentIndex={2}
          totalCount={5}
          onPrevious={onPrevious}
          onNext={onNext}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Previous event" }));
    expect(onPrevious).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    expect(onNext).toHaveBeenCalledTimes(1);

    // Global keyboard shortcuts
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(onNext).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(window, { key: "k" });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(onPrevious).toHaveBeenCalledTimes(3);

    // Ignored inside input and Monaco editor
    fireEvent.keyDown(screen.getByLabelText("Search input"), { key: "j" });
    fireEvent.keyDown(screen.getByLabelText("Monaco input"), { key: "k" });
    expect(onNext).toHaveBeenCalledTimes(3);
    expect(onPrevious).toHaveBeenCalledTimes(3);

    // Escape closes docked inspector
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("emits include and exclude filters for overview fields and custom attributes", () => {
    const onFilterByField = vi.fn();

    render(
      <EventDetailDrawer
        event={sampleEvent}
        open={true}
        onOpenChange={vi.fn()}
        mode="docked"
        onFilterByField={onFilterByField}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Include environment = prod-us-east-1" }));
    expect(onFilterByField).toHaveBeenCalledWith("environment", "=", "prod-us-east-1");

    fireEvent.click(screen.getByRole("button", { name: "Exclude route != /v1/checkout" }));
    expect(onFilterByField).toHaveBeenCalledWith("route", "!=", "/v1/checkout");

    // Switch to Attrs tab
    fireEvent.click(screen.getByRole("tab", { name: /Attrs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Include attrs.customer_tier = enterprise" }));
    expect(onFilterByField).toHaveBeenCalledWith("attrs.customer_tier", "=", "enterprise");

    fireEvent.click(screen.getByRole("button", { name: "Exclude attrs.retry_count != 3" }));
    expect(onFilterByField).toHaveBeenCalledWith("attrs.retry_count", "!=", "3");

    // Nested object attribute should not render filter buttons
    expect(screen.queryByRole("button", { name: /Include attrs\.nested/ })).toBeNull();
  });
});

describe("EventDetailDrawer click-to-filter actions", () => {
  const clickFilterEvent = {
    event_id: "evt-101",
    trace_id: "tr-999",
    service: "checkout-api",
    level: "error",
    region: "us-east-1",
    host: "checkout-pod-7",
    outcome: "failure",
    event_state: "completed",
    route: "/api/payment",
    method: "POST",
    attrs: {
      customer_tier: "enterprise",
      retry_count: 3,
      nested_meta: { a: 1 },
      "bad|field": "oops",
    },
  };

  it("exposes individual Include, Exclude, and Group-by controls for split overview fields", () => {
    const onAddFilter = vi.fn();
    const onGroupBy = vi.fn();

    render(
      <EventDetailDrawer
        event={clickFilterEvent}
        open={true}
        onOpenChange={() => {}}
        onAddFilter={onAddFilter}
        onGroupBy={onGroupBy}
      />,
    );

    fireEvent.click(screen.getByLabelText("Include region = us-east-1"));
    expect(onAddFilter).toHaveBeenCalledWith("region", "=", "us-east-1");

    fireEvent.click(screen.getByLabelText("Exclude host != checkout-pod-7"));
    expect(onAddFilter).toHaveBeenCalledWith("host", "!=", "checkout-pod-7");

    fireEvent.click(screen.getByLabelText("Include outcome = failure"));
    expect(onAddFilter).toHaveBeenCalledWith("outcome", "=", "failure");

    fireEvent.click(screen.getByLabelText("Group by event_state"));
    expect(onGroupBy).toHaveBeenCalledWith("event_state");
  });

  it("prefixes scalar custom attributes with attrs. and omits non-scalar or invalid keys", () => {
    const onAddFilter = vi.fn();
    const onGroupBy = vi.fn();

    render(
      <EventDetailDrawer
        event={clickFilterEvent}
        open={true}
        onOpenChange={() => {}}
        onAddFilter={onAddFilter}
        onGroupBy={onGroupBy}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Attrs/i }));

    fireEvent.click(screen.getByLabelText("Include attrs.customer_tier = enterprise"));
    expect(onAddFilter).toHaveBeenCalledWith("attrs.customer_tier", "=", "enterprise");

    fireEvent.click(screen.getByLabelText("Exclude attrs.retry_count != 3"));
    expect(onAddFilter).toHaveBeenCalledWith("attrs.retry_count", "!=", "3");

    fireEvent.click(screen.getByLabelText("Group by attrs.customer_tier"));
    expect(onGroupBy).toHaveBeenCalledWith("attrs.customer_tier");

    // Non-scalar object attribute and invalid identifier attribute must not expose filter buttons
    expect(screen.queryByLabelText(/Include attrs\.nested_meta/)).toBeNull();
    expect(screen.queryByLabelText(/Include attrs\.bad\|field/)).toBeNull();
  });
});

describe("EventDetailDrawer adaptive rendering", () => {
  it("renders a Query Row badge, copyable field cards, and hides empty tabs and Cortex action for summarize rows", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const summarizeRow = {
      route: "/api/v1/checkout",
      event_count: 1482,
      p50_duration_ms: 48.2,
      p95_duration_ms: 312.5,
    };

    render(
      <EventDetailDrawer
        event={summarizeRow}
        open={true}
        onOpenChange={() => {}}
        onReconstructCortex={vi.fn()}
        onAddToDiff={vi.fn()}
      />,
    );

    expect(screen.getByText("Query Row")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "/api/v1/checkout" })).toBeTruthy();

    // Must not fabricate default "info" or "unknown" badges
    expect(screen.queryByText(/^info$/i)).toBeNull();
    expect(screen.queryByText(/^unknown$/i)).toBeNull();

    // Reconstruct in Cortex is hidden when no trace_id / incident_id / event_id exists
    expect(screen.queryByText("Reconstruct in Cortex")).toBeNull();
    expect(screen.getByText("Compare Diff")).toBeTruthy();

    // Only Overview and Raw JSON tabs are shown when Attrs, Lifecycle, and Error are empty
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent?.trim());
    expect(tabs).toEqual(["Overview", "Raw JSON"]);

    // Every returned field is rendered in Overview with copyable values
    expect(screen.getByText("event_count")).toBeTruthy();
    expect(screen.getByText("1482")).toBeTruthy();
    expect(screen.getByText("p50_duration_ms")).toBeTruthy();
    expect(screen.getByText("48.2")).toBeTruthy();
    expect(screen.getByText("p95_duration_ms")).toBeTruthy();
    expect(screen.getByText("312.5")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy p95_duration_ms" }));
    });
    expect(writeText).toHaveBeenCalledWith("312.5");
  });

  it("shows Trace Waterfall and Reconstruct in Cortex when a non-canonical row includes trace_id", () => {
    const onViewTrace = vi.fn();
    const onReconstructCortex = vi.fn();
    render(
      <EventDetailDrawer
        event={{ trace_id: "trace-abc-123", event_count: 14, max_duration_ms: 820 }}
        open={true}
        onOpenChange={() => {}}
        onViewTrace={onViewTrace}
        onReconstructCortex={onReconstructCortex}
      />,
    );

    expect(screen.getByText("Query Row")).toBeTruthy();
    expect(screen.getByText("Trace Waterfall")).toBeTruthy();
    expect(screen.getByText("Reconstruct in Cortex")).toBeTruthy();
  });

  it("preserves canonical event badges, tabs, and appends Computed Fields for extend queries", () => {
    const extendedEvent = {
      event_id: "evt-900",
      timestamp: "2026-12-11T10:00:00Z",
      service: "checkout",
      level: "error",
      event: "checkout.failed",
      duration_ms: 412.3,
      status_code: 500,
      route: "/api/v1/checkout",
      method: "POST",
      latency_bucket: "slow",
      error_ratio: 0.42,
    };

    render(
      <EventDetailDrawer
        event={extendedEvent}
        open={true}
        onOpenChange={() => {}}
        onReconstructCortex={vi.fn()}
      />,
    );

    expect(screen.queryByText("Query Row")).toBeNull();
    expect(screen.getByText("error")).toBeTruthy();
    expect(screen.getByText("checkout")).toBeTruthy();
    expect(screen.getByText("HTTP 500")).toBeTruthy();
    expect(screen.getByText("Reconstruct in Cortex")).toBeTruthy();

    // All 5 canonical tabs remain available
    const tablist = screen.getByRole("tablist");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(5);

    // Canonical Overview cards + Computed Fields section
    expect(screen.getByText("Event ID")).toBeTruthy();
    expect(screen.getByText("evt-900")).toBeTruthy();
    expect(screen.getByText("Computed Fields")).toBeTruthy();
    expect(screen.getByText("latency_bucket")).toBeTruthy();
    expect(screen.getByText("slow")).toBeTruthy();
    expect(screen.getByText("error_ratio")).toBeTruthy();
    expect(screen.getByText("0.42")).toBeTruthy();
  });
});
