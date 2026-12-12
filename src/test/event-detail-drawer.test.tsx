// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
