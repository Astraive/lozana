// @vitest-environment jsdom
import React, { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LiveTailView } from "@/components/live/LiveTailView";
import { LiveStreamClient } from "@/lib/api/streaming";
import { useAppStore } from "@/stores/app.store";

function createEventLine(overrides: Record<string, unknown> = {}): string {
  const id = String(overrides.event_id ?? `evt-${Math.random()}`);
  return JSON.stringify({
    event_id: id,
    timestamp: "2026-08-24T12:00:00Z",
    service: "checkout",
    kind: "log",
    level: "info",
    event: `event.${id}`,
    outcome: "ok",
    event_state: "completed",
    ...overrides,
  });
}

function createControlledNdjsonResponse() {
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

  const pushLine = (line: string) => {
    pushChunk(`${line}\n`);
  };

  const pushEvent = (overrides: Record<string, unknown> = {}) => {
    pushLine(createEventLine(overrides));
  };

  const pushEvents = (items: Array<Record<string, unknown>>) => {
    pushChunk(`${items.map((item) => createEventLine(item)).join("\n")}\n`);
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

  return { response, pushLine, pushEvent, pushEvents, close };
}

const DEFAULTS = {
  collectorUrl: "http://localhost:9308",
  cortexUrl: "http://localhost:9312",
  wsUrl: "ws://localhost:9308/ws/tail",
  apiKey: "",
  activeCollector: "",
  activeEnvironment: "all" as const,
};

function getActiveAlerts() {
  return screen.queryAllByRole("alert").filter((el) => Boolean(el.textContent?.trim()));
}

function renderLiveTail(ui: React.ReactNode = <LiveTailView />) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("LiveTailView batching, caching, and virtualization", () => {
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
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    rafCallbacks = new Map();
    nextRafId = 0;
    cancelledRafIds = [];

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
      ...DEFAULTS,
      activeCollector: "local",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAppStore.setState({ ...DEFAULTS });
  });

  it("coalesces bursts of incoming events into a single requestAnimationFrame flush", async () => {
    const stream = createControlledNdjsonResponse();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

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

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    renderCount = 0;
    getEventsSpy.mockClear();

    // Emit 25 events in a burst before the animation frame fires
    stream.pushEvents(
      Array.from({ length: 25 }, (_, i) => ({ event_id: `burst-${i}`, event: `msg-${i}` }))
    );

    await waitFor(() => {
      expect(rafCallbacks.size).toBe(1);
    });

    // No render or getEvents copy should have occurred before rAF flushes
    expect(renderCount).toBe(0);
    expect(getEventsSpy).toHaveBeenCalledTimes(0);

    act(() => {
      flushAnimationFrames();
    });

    expect(renderCount).toBe(1);
    expect(getEventsSpy).toHaveBeenCalledTimes(1);
    stream.close();
  });

  it("cancels pending animation frames on clear and on unmount", async () => {
    const stream = createControlledNdjsonResponse();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    const view = renderLiveTail();
    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    // Queue a pending frame and click Clear before it fires
    stream.pushEvent({ event_id: "evt-clear-1" });
    await waitFor(() => {
      expect(rafCallbacks.size).toBe(1);
    });
    const firstFrameId = nextRafId;

    act(() => {
      fireEvent.click(view.getByRole("button", { name: /clear/i }));
    });
    expect(cancelledRafIds).toContain(firstFrameId);
    expect(rafCallbacks.size).toBe(0);

    // Queue another frame and unmount before it fires
    stream.pushEvent({ event_id: "evt-unmount-1" });
    await waitFor(() => {
      expect(rafCallbacks.size).toBe(1);
    });
    const secondFrameId = nextRafId;

    view.unmount();
    expect(cancelledRafIds).toContain(secondFrameId);
    expect(rafCallbacks.size).toBe(0);
    stream.close();
  });

  it("virtualizes large event lists and updates the visible slice on scroll", async () => {
    const stream = createControlledNdjsonResponse();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    const view = renderLiveTail();
    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    // Disable auto-scroll so we stay at top (scrollTop = 0)
    act(() => {
      fireEvent.click(view.getByRole("button", { name: /auto-scroll/i }));
    });

    // Emit 400 events (exceeds 600px default viewport / 28px row + 20 overscan = ~42 rows)
    stream.pushEvents(
      Array.from({ length: 400 }, (_, i) => ({ event_id: `virt-${i}`, event: `row-item-${i}` }))
    );

    await waitFor(() => {
      expect(rafCallbacks.size).toBe(1);
    });
    act(() => {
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
    stream.close();
  });

  it("supports pause/resume, regex filtering, keyword highlighting, and ring buffer resizing", async () => {
    const stream = createControlledNdjsonResponse();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    const view = renderLiveTail();
    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    // Emit 600 events into the default 1,000-capacity buffer
    stream.pushEvents(
      Array.from({ length: 600 }, (_, i) => ({
        event_id: `evt-${i}`,
        event: i === 599 ? "panic-at-checkout" : `normal-op-${i}`,
        level: i === 599 ? "error" : "info",
      }))
    );

    await waitFor(() => {
      expect(rafCallbacks.size).toBe(1);
    });
    act(() => {
      flushAnimationFrames();
    });

    // Pause stream: new events should not be added to the buffer
    act(() => {
      fireEvent.click(view.getByRole("button", { name: /pause stream/i }));
    });
    expect(view.getByRole("button", { name: /resume stream/i })).toBeTruthy();

    stream.pushEvent({ event_id: "evt-while-paused", event: "dropped-while-paused" });
    await act(async () => {
      await Promise.resolve();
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

    // Keyword highlight applies semantic warning highlight styling
    const highlightInput = view.getByPlaceholderText("Highlight keyword (e.g. panic, 500)...");
    act(() => {
      fireEvent.change(highlightInput, { target: { value: "PANIC" } });
    });
    const highlightedRow = view.getByText("panic-at-checkout").closest(".cursor-pointer");
    expect(highlightedRow?.className).toContain("bg-status-warning-surface");
    expect(highlightedRow?.className).toContain("border-status-warning-border");
    stream.close();
  });
});

describe("LiveTailView", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useAppStore.setState({
      ...DEFAULTS,
      apiKey: "lz_sec_live_kadmin_testsecret",
      activeEnvironment: "production",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAppStore.setState({ ...DEFAULTS });
  });

  it("defaults to NDJSON /tail, shows /tail (NDJSON) endpoint, and streams events", async () => {
    const stream = createControlledNdjsonResponse();
    const fetchMock = vi.fn(async () => stream.response);
    vi.stubGlobal("fetch", fetchMock);

    renderLiveTail();

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    expect(getActiveAlerts()).toHaveLength(0);
    expect(screen.getByText("Waiting for live wide events to stream...")).toBeTruthy();
    expect(screen.getByText("Endpoint: /tail (NDJSON)")).toBeTruthy();
    expect(screen.queryByText(/:9308/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:9308/tail");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer lz_sec_live_kadmin_testsecret"
    );
    expect((init.headers as Record<string, string>)["X-Loza-Env"]).toBe("production");

    stream.pushLine(
      JSON.stringify({
        event_id: "evt-live-1",
        timestamp: "2026-12-11T10:15:00Z",
        service: "checkout",
        level: "info",
        event: "order.created",
      })
    );

    await waitFor(() => {
      expect(screen.getByText("order.created")).toBeTruthy();
      expect(screen.getByText("checkout")).toBeTruthy();
    });

    stream.close();
  });

  it("supports pause/resume and client-side filtering", async () => {
    const stream = createControlledNdjsonResponse();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response));

    renderLiveTail();

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    stream.pushLine(
      JSON.stringify({
        event_id: "evt-1",
        timestamp: "2026-12-11T10:15:00Z",
        service: "checkout",
        level: "error",
        event: "payment.failed",
      })
    );
    stream.pushLine(
      JSON.stringify({
        event_id: "evt-2",
        timestamp: "2026-12-11T10:15:01Z",
        service: "billing",
        level: "info",
        event: "invoice.sent",
      })
    );

    await waitFor(() => {
      expect(screen.getByText("payment.failed")).toBeTruthy();
      expect(screen.getByText("invoice.sent")).toBeTruthy();
    });

    // Pause stream
    fireEvent.click(screen.getByRole("button", { name: /pause stream/i }));
    await waitFor(() => {
      expect(screen.getByText("paused")).toBeTruthy();
    });

    // Resume stream
    fireEvent.click(screen.getByRole("button", { name: /resume stream/i }));
    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    // Regex filter
    const regexInput = screen.getByPlaceholderText("Regex search filter...");
    fireEvent.change(regexInput, { target: { value: "payment" } });

    await waitFor(() => {
      expect(screen.getByText("payment.failed")).toBeTruthy();
      expect(screen.queryByText("invoice.sent")).toBeNull();
    });

    stream.close();
  });

  it("displays an error panel on 401 with Reconnect and Settings link, and clears it after Reconnect succeeds", async () => {
    const stream = createControlledNdjsonResponse();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      } as unknown as Response)
      .mockResolvedValueOnce(stream.response);
    vi.stubGlobal("fetch", fetchMock);

    renderLiveTail();

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      const [alert] = getActiveAlerts();
      expect(alert).toBeTruthy();
      expect(within(alert).getByText("Live tail connection failed")).toBeTruthy();
      expect(within(alert).getByText("HTTP 401: Unauthorized")).toBeTruthy();
      expect(within(alert).getByText("Endpoint: /tail (NDJSON)")).toBeTruthy();
      expect(within(alert).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
        "/settings"
      );
    });

    const [alert] = getActiveAlerts();
    fireEvent.click(within(alert).getByRole("button", { name: /reconnect/i }));

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
      expect(getActiveAlerts()).toHaveLength(0);
    });

    stream.close();
  });

  it("displays an error panel on 403 and network failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: "Forbidden",
      } as unknown as Response)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    renderLiveTail();

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      const [alert] = getActiveAlerts();
      expect(alert?.textContent).toContain("HTTP 403: Forbidden");
    });

    fireEvent.click(within(getActiveAlerts()[0]).getByRole("button", { name: /reconnect/i }));

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      const [alert] = getActiveAlerts();
      expect(alert?.textContent).toContain("Failed to fetch");
    });
  });

  it("displays the exact TLS validation error for non-loopback http:// endpoints with an API key", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    useAppStore.setState({
      collectorUrl: "http://collector.example.com",
      apiKey: "lz_remote_key",
    });

    renderLiveTail();

    await waitFor(() => {
      const [alert] = getActiveAlerts();
      expect(alert).toBeTruthy();
      expect(within(alert).getByText("Live tail connection failed")).toBeTruthy();
      expect(
        within(alert).getByText(
          "Plaintext endpoints are only allowed on localhost; use https:// or wss:// for collector.example.com"
        )
      ).toBeTruthy();
      expect(within(alert).getByText("Endpoint: /tail (NDJSON)")).toBeTruthy();
      expect(within(alert).getByRole("button", { name: /reconnect/i })).toBeTruthy();
      expect(within(alert).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
        "/settings"
      );
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/Waiting for live wide events/i)).toBeNull();
  });

  it("keeps buffered events visible and shows a dismissible inline error banner when stream errors mid-session", async () => {
    const stream = createControlledNdjsonResponse();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(stream.response)
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    renderLiveTail();

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    stream.pushLine(
      JSON.stringify({
        event_id: "evt-buffered-1",
        timestamp: "2026-12-11T21:45:00Z",
        level: "info",
        service: "checkout",
        message: "order.created",
      })
    );

    await waitFor(() => {
      expect(screen.getByText("order.created")).toBeTruthy();
    });
    expect(getActiveAlerts()).toHaveLength(0);

    // Trigger a reconnect that fails with 401 while buffered events are present.
    fireEvent.change(screen.getByPlaceholderText("Filter by service..."), {
      target: { value: "checkout" },
    });

    await waitFor(() => {
      expect(screen.getByText("order.created")).toBeTruthy();
      const [banner] = getActiveAlerts();
      expect(banner).toBeTruthy();
      expect(within(banner).getByText("HTTP 401: Unauthorized")).toBeTruthy();
      expect(within(banner).getByRole("button", { name: /reconnect/i })).toBeTruthy();
      expect(within(banner).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
        "/settings"
      );
    });

    // Dismissing the banner hides it while keeping buffered events visible.
    fireEvent.click(within(getActiveAlerts()[0]).getByRole("button", { name: /dismiss error/i }));
    expect(getActiveAlerts()).toHaveLength(0);
    expect(screen.getByText("order.created")).toBeTruthy();

    stream.close();
  });
});
