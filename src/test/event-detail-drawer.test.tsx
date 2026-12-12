// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EventDetailDrawer click-to-filter actions", () => {
  const sampleEvent = {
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
        event={sampleEvent}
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
        event={sampleEvent}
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
