// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
