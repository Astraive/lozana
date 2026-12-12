// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";

afterEach(() => {
  cleanup();
});

describe("EventDiffModal non-event rows", () => {
  it("omits missing service and level fallbacks and labels non-event rows with their primary field value", () => {
    const rows = [
      { route: "/api/v1/checkout", event_count: 1482, p95_duration_ms: 312.5 },
      { route: "/api/v1/orders", event_count: 940, p95_duration_ms: 184.7 },
    ];

    render(
      <EventDiffModal
        events={rows}
        open={true}
        onOpenChange={() => {}}
      />,
    );

    expect(screen.getByText("Row A (Left)")).toBeTruthy();
    expect(screen.getByText("Row B (Right)")).toBeTruthy();
    expect(screen.getAllByText("/api/v1/checkout").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("/api/v1/orders").length).toBeGreaterThanOrEqual(2);

    // Must not fabricate "unknown" or "info"
    expect(screen.queryByText(/^unknown$/i)).toBeNull();
    expect(screen.queryByText(/^info$/i)).toBeNull();
  });

  it("renders service and level when present on canonical events", () => {
    const events = [
      { event_id: "evt-1", event: "http.request", service: "checkout", level: "error" },
      { event_id: "evt-2", event: "http.request", service: "payments", level: "warn" },
    ];

    render(
      <EventDiffModal
        events={events}
        open={true}
        onOpenChange={() => {}}
      />,
    );

    expect(screen.getByText("Event A (Left)")).toBeTruthy();
    expect(screen.getByText("Event B (Right)")).toBeTruthy();
    expect(screen.getAllByText("checkout").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("payments").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("error").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("warn").length).toBeGreaterThanOrEqual(1);
  });
});
