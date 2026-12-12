// @vitest-environment jsdom
import React, { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { LiveTailView } from "@/components/live/LiveTailView";
import { LiveStreamClient } from "@/lib/api/streaming";
import { useAppStore } from "@/stores/app.store";

class FakeTailWebSocket {
  static instances: FakeTailWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeTailWebSocket.instances.push(this);
  }

  close(): void {}

  open(): void {
    this.onopen?.();
  }

  emitEvent(overrides: Record<string, unknown> = {}): void {
    const id = String(overrides.event_id ?? `evt-${Math.random()}`);
    this.onmessage?.({
      data: JSON.stringify({
        event_id: id,
        timestamp: "2026-08-24T12:00:00Z",
        service: "checkout",
        kind: "log",
        level: "info",
        event: `event.${id}`,
        outcome: "ok",
        event_state: "completed",
        ...overrides,
      }),
    });
  }
}

let rafCallbacks: Map<number, FrameRequestCallback>;
let nextRafId: number;
let cancelledRafIds: number[];

function flushAnimationFrames() {
  const entries = Array.from(rafCallbacks.entries());
  rafCallbacks.clear();
  for (const [, cb] of entries) {
    cb(performance.now());
  }
}

beforeEach(() => {
  FakeTailWebSocket.instances = [];
  rafCallbacks = new Map();
  nextRafId = 0;
  cancelledRafIds = [];

  vi.stubGlobal("WebSocket", FakeTailWebSocket);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = ++nextRafId;
    rafCallbacks.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    cancelledRafIds.push(id);
    rafCallbacks.delete(id);
  });

  useAppStore.setState({
    wsUrl: "ws://localhost:9308/ws/tail",
    apiKey: "",
    activeCollector: "local",
    activeEnvironment: "all",
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("LiveTailView batching, caching, and virtualization", () => {
  it("coalesces bursts of incoming events into a single requestAnimationFrame flush", () => {
    let renderCount = 0;
    const onRender: React.ProfilerOnRenderCallback = () => {
      renderCount++;
    };

    const getEventsSpy = vi.spyOn(LiveStreamClient.prototype, "getEvents");

    render(
      <Profiler id="LiveTailView" onRender={onRender}>
        <LiveTailView />
      </Profiler>
    );

    const socket = FakeTailWebSocket.instances[0]!;
    act(() => {
      socket.open();
    });

    renderCount = 0;
    getEventsSpy.mockClear();

    // Emit 25 separate messages before the animation frame fires
    for (let i = 0; i < 25; i++) {
      act(() => {
        socket.emitEvent({ event_id: `burst-${i}`, event: `msg-${i}` });
      });
    }

    // No render or getEvents copy should have occurred before rAF flushes
    expect(renderCount).toBe(0);
    expect(getEventsSpy).toHaveBeenCalledTimes(0);
    expect(rafCallbacks.size).toBe(1);

    act(() => {
      flushAnimationFrames();
    });

    expect(renderCount).toBe(1);
    expect(getEventsSpy).toHaveBeenCalledTimes(1);
  });

  it("cancels pending animation frames on clear and on unmount", () => {
    const view = render(<LiveTailView />);
    const socket = FakeTailWebSocket.instances[0]!;
    act(() => {
      socket.open();
    });

    // Queue a pending frame and click Clear before it fires
    act(() => {
      socket.emitEvent({ event_id: "evt-clear-1" });
    });
    expect(rafCallbacks.size).toBe(1);
    const firstFrameId = nextRafId;

    act(() => {
      fireEvent.click(view.getByRole("button", { name: /clear/i }));
    });
    expect(cancelledRafIds).toContain(firstFrameId);
    expect(rafCallbacks.size).toBe(0);

    // Queue another frame and unmount before it fires
    act(() => {
      socket.emitEvent({ event_id: "evt-unmount-1" });
    });
    expect(rafCallbacks.size).toBe(1);
    const secondFrameId = nextRafId;

    view.unmount();
    expect(cancelledRafIds).toContain(secondFrameId);
    expect(rafCallbacks.size).toBe(0);
  });

  it("virtualizes large event lists and updates the visible slice on scroll", () => {
    const view = render(<LiveTailView />);
    const socket = FakeTailWebSocket.instances[0]!;
    act(() => {
      socket.open();
    });

    // Disable auto-scroll so we stay at top (scrollTop = 0)
    act(() => {
      fireEvent.click(view.getByRole("button", { name: /auto-scroll/i }));
    });

    // Emit 400 events (exceeds 600px default viewport / 28px row + 20 overscan = ~42 rows)
    act(() => {
      for (let i = 0; i < 400; i++) {
        socket.emitEvent({ event_id: `virt-${i}`, event: `row-item-${i}` });
      }
      flushAnimationFrames();
    });

    const scrollContainer = view.container.querySelector<HTMLElement>(".overflow-y-auto")!;
    const initialRows = scrollContainer.querySelectorAll(".cursor-pointer");
    expect(initialRows.length).toBeGreaterThan(0);
    expect(initialRows.length).toBeLessThan(60);
    expect(view.queryByText("row-item-0")).not.toBeNull();
    expect(view.queryByText("row-item-300")).toBeNull();

    // Scroll down to row ~300 (300 * 28 = 8400px)
    act(() => {
      scrollContainer.scrollTop = 300 * 28;
      fireEvent.scroll(scrollContainer);
    });

    expect(view.queryByText("row-item-0")).toBeNull();
    expect(view.queryByText("row-item-300")).not.toBeNull();
    const scrolledRows = scrollContainer.querySelectorAll(".cursor-pointer");
    expect(scrolledRows.length).toBeLessThan(60);
  });

  it("supports pause/resume, regex filtering, keyword highlighting, and ring buffer resizing", () => {
    const view = render(<LiveTailView />);
    const socket = FakeTailWebSocket.instances[0]!;
    act(() => {
      socket.open();
    });

    // Emit 600 events into the default 1,000-capacity buffer
    act(() => {
      for (let i = 0; i < 600; i++) {
        socket.emitEvent({
          event_id: `evt-${i}`,
          event: i === 599 ? "panic-at-checkout" : `normal-op-${i}`,
          level: i === 599 ? "error" : "info",
        });
      }
      flushAnimationFrames();
    });

    // Pause stream: new events should not be added to the buffer
    act(() => {
      fireEvent.click(view.getByRole("button", { name: /pause stream/i }));
    });
    expect(view.getByRole("button", { name: /resume stream/i })).toBeTruthy();

    act(() => {
      socket.emitEvent({ event_id: "evt-while-paused", event: "dropped-while-paused" });
      flushAnimationFrames();
    });
    expect(view.queryByText("dropped-while-paused")).toBeNull();

    // Resume stream
    act(() => {
      fireEvent.click(view.getByRole("button", { name: /resume stream/i }));
    });

    // Shrink capacity to 500: list updates immediately without waiting for a stats tick
    const capacitySelect = view.container.querySelectorAll("select")[0]!;
    act(() => {
      fireEvent.change(capacitySelect, { target: { value: "500" } });
    });
    expect(view.getByText(/500 \/ 500 in buffer/)).toBeTruthy();
    expect(view.queryByText("normal-op-0")).toBeNull();

    // Regex filter narrows display to the matching event
    const regexInput = view.getByPlaceholderText("Regex search filter...");
    act(() => {
      fireEvent.change(regexInput, { target: { value: "panic-at-checkout" } });
    });
    expect(view.queryByText("panic-at-checkout")).not.toBeNull();
    expect(view.queryByText("normal-op-598")).toBeNull();

    // Keyword highlight applies amber highlight styling
    const highlightInput = view.getByPlaceholderText("Highlight keyword (e.g. panic, 500)...");
    act(() => {
      fireEvent.change(highlightInput, { target: { value: "PANIC" } });
    });
    const highlightedRow = view.getByText("panic-at-checkout").closest(".cursor-pointer");
    expect(highlightedRow?.className).toContain("border-amber-400");
  });
});
