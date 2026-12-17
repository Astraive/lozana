// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  LiveStreamClient,
  RingBuffer,
  getEventLowerSearchText,
  getEventSearchText,
} from "@/lib/api/streaming";
import { LiveTailView } from "@/components/live/LiveTailView";
import { useAppStore } from "@/stores/app.store";
import type { Panel } from "@/types/dashboard";

const panelState = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: () => ({
    data: { rows: panelState.rows },
    isLoading: false,
    isFetching: false,
    error: null,
  }),
}));

vi.mock("@/stores/dashboard.store", () => ({
  useDashboardStore: (selector: (value: unknown) => unknown) =>
    selector({
      interpolateQuery: (query: string) => query,
      isEditingLayout: false,
    }),
}));

import { LogStreamPanel } from "@/components/panels/LogStreamPanel";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols?: string[]
  ) {
    MockWebSocket.instances.push(this);
  }

  close(): void {}

  open(): void {
    this.onopen?.();
  }

  emitRaw(payload: string): void {
    this.onmessage?.({ data: payload });
  }
}

function makeRawEvent(index: number, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    event_id: `evt-${index}`,
    timestamp: `2026-12-11T12:00:${String(index % 60).padStart(2, "0")}Z`,
    service: index % 2 === 0 ? "checkout" : "payments",
    event: `order.processed.${index}`,
    kind: "event",
    level: index % 10 === 0 ? "error" : "info",
    outcome: "ok",
    event_state: "completed",
    duration_ms: 12 + (index % 50),
    ...overrides,
  });
}

const logPanel: Panel = {
  id: "panel-virtual",
  title: "Live Logs",
  type: "logstream",
  query: "from events",
  position: { x: 0, y: 0, w: 6, h: 4 },
};

beforeEach(() => {
  cleanup();
  MockWebSocket.instances = [];
  panelState.rows = [];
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

describe("LiveStreamClient batching, TextEncoder reuse, and cached search text", () => {
  it("batches a 500-event WebSocket burst into a single animation-frame flush without per-message RingBuffer.toArray", () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.stubGlobal("WebSocket", MockWebSocket);

    const toArraySpy = vi.spyOn(RingBuffer.prototype, "toArray");
    const client = new LiveStreamClient(1000);
    const batches: number[] = [];
    client.onEventBatch((batch) => batches.push(batch.length));
    client.connect(true);

    const socket = MockWebSocket.instances[0]!;
    socket.open();

    const payloads = Array.from({ length: 500 }, (_, i) => makeRawEvent(i));
    for (const payload of payloads) {
      socket.emitRaw(payload);
    }

    // No batch delivered yet before animation frame, and RingBuffer.toArray was never called.
    expect(batches).toEqual([]);
    expect(toArraySpy).not.toHaveBeenCalled();
    expect(rafQueue).toHaveLength(1);

    // Flush the animation frame: all 500 events delivered in one batch.
    rafQueue.shift()!(16);
    expect(batches).toEqual([500]);
    expect(client.getStats().bufferSize).toBe(500);

    client.disconnect();
  });

  it("reuses a single TextEncoder instance across WebSocket messages", () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    let encoderConstructions = 0;
    const NativeTextEncoder = globalThis.TextEncoder;
    class CountingTextEncoder extends NativeTextEncoder {
      constructor() {
        super();
        encoderConstructions++;
      }
    }
    vi.stubGlobal("TextEncoder", CountingTextEncoder);

    const client = new LiveStreamClient(100);
    expect(encoderConstructions).toBe(1);

    client.connect(true);
    const socket = MockWebSocket.instances[0]!;
    socket.open();

    const payloads = Array.from({ length: 20 }, (_, i) => makeRawEvent(i));
    for (const payload of payloads) {
      socket.emitRaw(payload);
    }

    expect(encoderConstructions).toBe(1);
    expect(client.getStats().bytesReceived).toBeGreaterThan(0);

    client.disconnect();
  });

  it("avoids JSON.stringify during regex filtering and search text lookup for streamed events", () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    const payloads = [
      makeRawEvent(1, { message: "panic in checkout worker" }),
      makeRawEvent(2, { message: "healthy heartbeat" }),
    ];

    const stringifySpy = vi.spyOn(JSON, "stringify");
    const client = new LiveStreamClient(100);
    client.setFilters({ searchRegex: "panic" });
    client.connect(true);

    const socket = MockWebSocket.instances[0]!;
    socket.open();

    for (const payload of payloads) {
      socket.emitRaw(payload);
    }

    const events = client.getEvents();
    expect(events).toHaveLength(1);
    expect(getEventSearchText(events[0]!)).toContain("panic in checkout worker");
    expect(getEventLowerSearchText(events[0]!)).toContain("panic in checkout worker");
    expect(stringifySpy).not.toHaveBeenCalled();

    client.disconnect();
  });
});

function createControlledNdjsonStream() {
  const encoder = new TextEncoder();
  const queue: Array<Uint8Array | null> = [];
  let waitingResolve: ((result: { done: boolean; value?: Uint8Array }) => void) | null = null;
  let closed = false;

  const pushChunk = (text: string) => {
    const chunk = encoder.encode(text);
    if (waitingResolve) {
      const resolve = waitingResolve;
      waitingResolve = null;
      resolve({ done: false, value: chunk });
    } else {
      queue.push(chunk);
    }
  };

  const pushLines = (lines: string[]) => {
    pushChunk(`${lines.join("\n")}\n`);
  };

  const close = () => {
    closed = true;
    if (waitingResolve) {
      const resolve = waitingResolve;
      waitingResolve = null;
      resolve({ done: true, value: undefined });
    } else {
      queue.push(null);
    }
  };

  const response = {
    ok: true,
    status: 200,
    statusText: "OK",
    body: {
      getReader() {
        return {
          read(): Promise<{ done: boolean; value?: Uint8Array }> {
            if (queue.length > 0) {
              const next = queue.shift();
              if (next === null || next === undefined) {
                return Promise.resolve({ done: true, value: undefined });
              }
              return Promise.resolve({ done: false, value: next });
            }
            if (closed) {
              return Promise.resolve({ done: true, value: undefined });
            }
            return new Promise((resolve) => {
              waitingResolve = resolve;
            });
          },
          cancel() {
            close();
          },
        };
      },
    },
  } as unknown as Response;

  return { response, pushLines, close };
}

describe("LiveTailView virtualization, decoupled stats, and auto-scroll", () => {
  it("caps mounted DOM rows below 100 for 5,000 buffered events and decouples stats ticks from RingBuffer.toArray", async () => {
    const rafQueue: FrameRequestCallback[] = [];
    const intervalCallbacks: Array<() => void> = [];
    const stream = createControlledNdjsonStream();

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const realSetInterval = window.setInterval.bind(window);
    const realClearInterval = window.clearInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(((
      cb: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof cb === "function" && delay === 1000) {
        intervalCallbacks.push(cb as () => void);
        return -intervalCallbacks.length;
      }
      return realSetInterval(cb, delay, ...args);
    }) as typeof window.setInterval);
    vi.spyOn(window, "clearInterval").mockImplementation(((id?: number) => {
      if (typeof id === "number" && id < 0) return;
      realClearInterval(id);
    }) as typeof window.clearInterval);
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    const payloads = Array.from({ length: 5000 }, (_, i) => makeRawEvent(i));
    const toArraySpy = vi.spyOn(RingBuffer.prototype, "toArray");

    const view = render(
      <MemoryRouter>
        <LiveTailView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(view.getByText("connected")).toBeTruthy();
    });

    // Switch capacity to 5,000 max
    const capacitySelect = view.container.querySelector("select")!;
    fireEvent.change(capacitySelect, { target: { value: "5000" } });

    toArraySpy.mockClear();

    stream.pushLines(payloads);
    await waitFor(() => {
      expect(rafQueue.length).toBeGreaterThan(0);
    });

    act(() => {
      while (rafQueue.length > 0) {
        rafQueue.shift()!(16);
      }
    });

    // RingBuffer.toArray called once for the whole 5,000-event burst
    expect(toArraySpy).toHaveBeenCalledTimes(1);

    // Mounted DOM rows stay well below 100 despite 5,000 buffered events
    const mountedRows = view.container.querySelectorAll("[data-index]");
    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(100);

    // 1-second speed meter tick must NOT copy the ring buffer
    toArraySpy.mockClear();
    act(() => {
      for (const tick of intervalCallbacks) tick();
    });
    expect(toArraySpy).not.toHaveBeenCalled();

    // Filtering & highlighting must not call JSON.stringify on streamed events
    const stringifySpy = vi.spyOn(JSON, "stringify");
    const regexInput = view.getByPlaceholderText("Regex search filter...");
    const highlightInput = view.getByPlaceholderText("Highlight keyword (e.g. panic, 500)...");

    act(() => {
      fireEvent.change(regexInput, { target: { value: "checkout" } });
      fireEvent.change(highlightInput, { target: { value: "order.processed" } });
    });

    const eventStringifyCalls = stringifySpy.mock.calls.filter(
      ([arg]) => typeof arg === "object" && arg !== null && "event_id" in arg
    );
    expect(eventStringifyCalls).toHaveLength(0);
    stream.close();
  });

  it("stops auto-scroll immediately when the user scrolls upward", async () => {
    const stream = createControlledNdjsonStream();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(16);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    const view = render(
      <MemoryRouter>
        <LiveTailView />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(view.getByText("connected")).toBeTruthy();
    });

    const scrollContainer = view.container.querySelector<HTMLElement>(".overflow-y-auto")!;

    Object.defineProperty(scrollContainer, "scrollHeight", { configurable: true, value: 1200 });
    Object.defineProperty(scrollContainer, "clientHeight", { configurable: true, value: 400 });

    stream.pushLines([makeRawEvent(1)]);
    await waitFor(() => {
      expect(view.getByText("order.processed.1")).toBeTruthy();
    });

    // Auto-scroll is active initially
    const autoScrollButton = view.getByRole("button", { name: /auto-scroll/i });
    expect(autoScrollButton.className).toContain("text-primary");

    // User scrolls upward away from bottom
    scrollContainer.scrollTop = 100;
    fireEvent.scroll(scrollContainer);

    expect(autoScrollButton.className).not.toContain("text-primary");
    stream.close();
  });
});

describe("LogStreamPanel virtualization", () => {
  it("mounts fewer than 100 DOM rows when rendering 500 query results", () => {
    panelState.rows = Array.from({ length: 500 }, (_, i) => ({
      event_id: `row-${i}`,
      timestamp: `2026-12-11T12:00:${String(i % 60).padStart(2, "0")}Z`,
      service: "api",
      level: i % 5 === 0 ? "warn" : "info",
      message: `log line ${i}`,
    }));

    const view = render(<LogStreamPanel panel={logPanel} />);
    const mountedRows = view.container.querySelectorAll("[data-index]");

    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(100);
  });
});
