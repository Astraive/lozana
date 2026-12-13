// @vitest-environment jsdom
import React, { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LiveTailView } from "@/components/live/LiveTailView";
import { LiveStreamClient, buildWebSocketProtocols } from "@/lib/api/streaming";
import { useAppStore } from "@/stores/app.store";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols: string[]
  ) {
    MockWebSocket.instances.push(this);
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

  emitError(): void {
    this.onerror?.();
  }

  emitClose(): void {
    this.onclose?.();
  }

  emitMessage(data: string): void {
    this.onmessage?.({ data });
  }
}

const DEFAULTS = {
  collectorUrl: "http://localhost:9308",
  cortexUrl: "http://localhost:9312",
  wsUrl: "ws://localhost:9308/ws/tail",
  apiKey: "",
  activeCollector: "",
  activeEnvironment: "all" as const,
};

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

function renderLiveTail(ui: React.ReactNode = <LiveTailView />) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MockWebSocket.instances = [];
  rafCallbacks = new Map();
  nextRafId = 0;
  cancelledRafIds = [];

  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = ++nextRafId;
    rafCallbacks.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    cancelledRafIds.push(id);
    rafCallbacks.delete(id);
  });

  useAppStore.setState({ ...DEFAULTS });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAppStore.setState({ ...DEFAULTS });
});

describe("LiveTailView batching, caching, and virtualization", () => {
  beforeEach(() => {
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
  });

  it("coalesces bursts of incoming events into a single requestAnimationFrame flush", () => {
    let renderCount = 0;
    const onRender: React.ProfilerOnRenderCallback = () => {
      renderCount++;
    };

    const getEventsSpy = vi.spyOn(LiveStreamClient.prototype, "getEvents");

    renderLiveTail(
      <Profiler id="LiveTailView" onRender={onRender}>
        <LiveTailView />
      </Profiler>
    );

    const socket = MockWebSocket.instances[0]!;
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
    const view = renderLiveTail();
    const socket = MockWebSocket.instances[0]!;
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
    const view = renderLiveTail();
    const socket = MockWebSocket.instances[0]!;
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
    const view = renderLiveTail();
    const socket = MockWebSocket.instances[0]!;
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

    // Keyword highlight applies semantic highlight styling
    const highlightInput = view.getByPlaceholderText("Highlight keyword (e.g. panic, 500)...");
    act(() => {
      fireEvent.change(highlightInput, { target: { value: "PANIC" } });
    });
    const highlightedRow = view.getByText("panic-at-checkout").closest(".cursor-pointer");
    expect(highlightedRow?.className).toContain("bg-log-highlight-bg");
    expect(highlightedRow?.className).toContain("border-warning");
  });
});

describe("LiveTailView error and status states", () => {
  it("attempts a WebSocket connection on default localhost with an API key", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ticket: "lz_wst_local_ticket" }),
    } as Response);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "lz_local_key",
    });

    renderLiveTail();

    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9308/ws/ticket",
      expect.objectContaining({ method: "POST" })
    );
    expect(MockWebSocket.instances[0].url).toBe("ws://localhost:9308/ws/tail");
    expect(MockWebSocket.instances[0].protocols).toEqual(
      buildWebSocketProtocols("lz_wst_local_ticket")
    );
    expect(MockWebSocket.instances[0].protocols.join(" ")).not.toContain("lz_local_key");
    expect(screen.queryByRole("alert")).toBeNull();
    fetchMock.mockRestore();
  });

  it("displays the exact TLS validation error for non-loopback ws:// endpoints with an API key", () => {
    useAppStore.setState({
      wsUrl: "ws://collector.example.com/ws/tail",
      apiKey: "lz_remote_key",
    });

    renderLiveTail();

    expect(MockWebSocket.instances).toHaveLength(0);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Live tail connection failed")).toBeTruthy();
    expect(
      within(alert).getByText(
        "Plaintext endpoints are only allowed on localhost; use https:// or wss:// for collector.example.com"
      )
    ).toBeTruthy();
    expect(
      within(alert).getByText("Endpoint: ws://collector.example.com/ws/tail (WebSocket)")
    ).toBeTruthy();
    expect(within(alert).getByRole("button", { name: /reconnect/i })).toBeTruthy();
    const settingsLink = within(alert).getByRole("link", { name: /check settings/i });
    expect(settingsLink.getAttribute("href")).toBe("/settings");
    expect(screen.queryByText(/Waiting for live wide events/i)).toBeNull();
  });

  it("shows the error panel with configured endpoint when Collector is unreachable and buffer is empty", () => {
    useAppStore.setState({
      wsUrl: "ws://localhost:9315/ws/tail",
      apiKey: "",
    });

    renderLiveTail();

    const socket = MockWebSocket.instances[0];
    act(() => {
      socket.emitError();
      socket.emitClose();
    });

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Live tail connection failed")).toBeTruthy();
    expect(within(alert).getByText("WebSocket connection error")).toBeTruthy();
    expect(
      within(alert).getByText("Endpoint: ws://localhost:9315/ws/tail (WebSocket)")
    ).toBeTruthy();
    expect(within(alert).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
      "/settings"
    );
    expect(screen.queryByText(/:9308/)).toBeNull();

    // Clicking Reconnect initiates a fresh socket attempt.
    fireEvent.click(within(alert).getByRole("button", { name: /reconnect/i }));
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("keeps buffered events visible and shows a dismissible inline error banner when stream errors mid-session", () => {
    useAppStore.setState({
      wsUrl: "ws://localhost:9315/ws/tail",
      apiKey: "",
    });

    renderLiveTail();

    const socket = MockWebSocket.instances[0];
    act(() => {
      socket.open();
      socket.emitMessage(
        JSON.stringify({
          event_id: "evt-1",
          timestamp: "2026-12-11T21:45:00Z",
          level: "info",
          service: "checkout",
          message: "order.created",
        })
      );
      flushAnimationFrames();
    });

    expect(screen.getByText("order.created")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => {
      socket.emitError();
      socket.emitClose();
    });

    // Buffered event stays visible alongside the inline alert banner.
    expect(screen.getByText("order.created")).toBeTruthy();
    const banner = screen.getByRole("alert");
    expect(within(banner).getByText("WebSocket connection error")).toBeTruthy();
    expect(within(banner).getByRole("button", { name: /reconnect/i })).toBeTruthy();
    expect(within(banner).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
      "/settings"
    );

    // Dismissing the banner hides it while keeping buffered events visible.
    fireEvent.click(within(banner).getByRole("button", { name: /dismiss error/i }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("order.created")).toBeTruthy();
  });

  it("displays the configured WebSocket URL instead of hardcoded :9308 when connected and waiting", () => {
    useAppStore.setState({
      wsUrl: "ws://127.0.0.1:9444/ws/tail",
      apiKey: "",
    });

    renderLiveTail();

    act(() => {
      MockWebSocket.instances[0].open();
    });

    expect(screen.getByText("Waiting for live wide events to stream...")).toBeTruthy();
    expect(screen.getByText("Endpoint: ws://127.0.0.1:9444/ws/tail (WebSocket)")).toBeTruthy();
    expect(screen.queryByText(/:9308/)).toBeNull();
  });
});
