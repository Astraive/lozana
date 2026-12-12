// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageLoader } from "@/app/app";
import { CopyButton } from "@/components/common/CopyButton";
import { PanelWrapper } from "@/components/panels/PanelWrapper";
import { LiveTailView } from "@/components/live/LiveTailView";
import type { Panel } from "@/types/dashboard";
import type { StreamConnectionStatus, StreamStats } from "@/lib/api/streaming";

const mockUseQueryEvents = vi.fn();

vi.mock("@/lib/hooks", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hooks")>("@/lib/hooks");
  return {
    ...actual,
    useQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
  };
});

let statusListener: ((status: StreamConnectionStatus) => void) | null = null;
let statsListener: ((stats: StreamStats) => void) | null = null;

vi.mock("@/lib/api/streaming", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/streaming")>("@/lib/api/streaming");
  class MockLiveStreamClient {
    private stats: StreamStats = {
      eventsPerSecond: 0,
      bufferSize: 0,
      bufferCapacity: 1000,
      droppedCount: 0,
      eventsReceived: 0,
      bytesReceived: 0,
    };
    getStats() {
      return this.stats;
    }
    getEvents() {
      return [];
    }
    onStatus(cb: (s: StreamConnectionStatus) => void) {
      statusListener = cb;
      return () => {
        statusListener = null;
      };
    }
    onStats(cb: (s: StreamStats) => void) {
      statsListener = cb;
      return () => {
        statsListener = null;
      };
    }
    onEvent() {
      return () => {};
    }
    onError() {
      return () => {};
    }
    connect() {}
    disconnect() {}
    reconnect() {}
    pause() {}
    resume() {}
    clearBuffer() {}
    setCapacity() {}
    setFilters() {}
  }
  return {
    ...actual,
    LiveStreamClient: MockLiveStreamClient,
  };
});

const SAMPLE_PANEL: Panel = {
  id: "p-1",
  title: "Ingested Events",
  type: "stat",
  query: "from events | summarize count()",
  position: { x: 0, y: 0, w: 4, h: 3 },
};

describe("Shared live-status components", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    statusListener = null;
    statsListener = null;
    mockUseQueryEvents.mockReset();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("PageLoader renders role=status with sr-only loading text and hides spinner", () => {
    const { container } = render(<PageLoader />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Loading page...");
    const spinner = container.querySelector(".animate-spin");
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
  });

  it("CopyButton keeps focus on the button and announces copy completion via polite live region", async () => {
    render(<CopyButton text="trace-123" />);
    const button = screen.getByRole("button", { name: "Copy to clipboard" });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    button.focus();
    expect(document.activeElement).toBe(button);

    await act(async () => {
      fireEvent.click(button);
    });

    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("status").textContent).toBe("Copied to clipboard");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("PanelWrapper announces query errors via role=alert and polite fetching/duration updates", async () => {
    mockUseQueryEvents.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
    });

    const { rerender } = render(
      <PanelWrapper panel={SAMPLE_PANEL}>
        {() => <div>Panel Body</div>}
      </PanelWrapper>
    );

    expect(screen.getByRole("status").textContent).toContain("Loading Ingested Events");

    // Transition to loaded with duration_ms
    mockUseQueryEvents.mockReturnValue({
      data: { rows: [], duration_ms: 42 },
      isLoading: false,
      isFetching: false,
      error: null,
    });
    rerender(
      <PanelWrapper panel={SAMPLE_PANEL}>
        {() => <div>Panel Body</div>}
      </PanelWrapper>
    );
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getByRole("status").textContent).toBe("Ingested Events updated in 42ms");

    // Rapid background poll within 5s throttle window should be suppressed
    mockUseQueryEvents.mockReturnValue({
      data: { rows: [], duration_ms: 19 },
      isLoading: false,
      isFetching: false,
      error: null,
    });
    rerender(
      <PanelWrapper panel={SAMPLE_PANEL}>
        {() => <div>Panel Body</div>}
      </PanelWrapper>
    );
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole("status").textContent).toBe("Ingested Events updated in 42ms");

    // Error state renders role=alert
    mockUseQueryEvents.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error("LQL syntax error"),
    });
    rerender(
      <PanelWrapper panel={SAMPLE_PANEL}>
        {() => <div>Panel Body</div>}
      </PanelWrapper>
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("LQL syntax error");
  });

  it("LiveTailView announces status transitions, throttles backpressure alerts, and keeps regex validation", async () => {
    render(
      <MemoryRouter>
        <LiveTailView />
      </MemoryRouter>
    );

    const statusRegion = screen.getByRole("status");
    expect(statusRegion.textContent).toContain("disconnected");

    await act(async () => {
      statusListener?.("connected");
    });
    expect(screen.getByRole("status").textContent).toContain("connected");

    // First dropped-event warning announces immediately via role=alert
    const alertRegion = screen.getByRole("alert");
    expect(alertRegion.textContent).toBe("");

    await act(async () => {
      statsListener?.({
        eventsPerSecond: 120,
        bufferSize: 1000,
        bufferCapacity: 1000,
        droppedCount: 15,
        eventsReceived: 1015,
        bytesReceived: 20480,
      });
    });
    expect(screen.getByRole("alert").textContent).toBe("15 dropped (backpressure)");

    // Burst within 5s throttle window does not flood the alert region
    await act(async () => {
      vi.advanceTimersByTime(1000);
      statsListener?.({
        eventsPerSecond: 140,
        bufferSize: 1000,
        bufferCapacity: 1000,
        droppedCount: 30,
        eventsReceived: 1030,
        bytesReceived: 24576,
      });
    });
    expect(screen.getByRole("alert").textContent).toBe("15 dropped (backpressure)");

    // After 5s cooldown, alert updates
    await act(async () => {
      vi.advanceTimersByTime(4500);
      statsListener?.({
        eventsPerSecond: 150,
        bufferSize: 1000,
        bufferCapacity: 1000,
        droppedCount: 50,
        eventsReceived: 1050,
        bytesReceived: 28672,
      });
    });
    expect(screen.getByRole("alert").textContent).toBe("50 dropped (backpressure)");

    // Regex validation remains intact
    const regexInput = screen.getByPlaceholderText("Regex search filter...");
    fireEvent.change(regexInput, { target: { value: "[invalid" } });
    expect(regexInput.getAttribute("aria-invalid")).toBe("true");
    expect(regexInput.getAttribute("aria-describedby")).toBe("live-tail-regex-error");
    const regexError = document.getElementById("live-tail-regex-error");
    expect(regexError?.getAttribute("role")).toBe("alert");
  });
});
