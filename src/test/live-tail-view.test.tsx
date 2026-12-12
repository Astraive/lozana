// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LiveTailView } from "@/components/live/LiveTailView";
import { useAppStore } from "@/stores/app.store";

function createControlledNdjsonResponse() {
  const encoder = new TextEncoder();
  const queue: Array<Uint8Array | null> = [];
  let waitingResolve: ((result: { done: boolean; value?: Uint8Array }) => void) | null = null;
  let closed = false;

  const pushLine = (line: string) => {
    const chunk = encoder.encode(`${line}\n`);
    if (waitingResolve) {
      const resolve = waitingResolve;
      waitingResolve = null;
      resolve({ done: false, value: chunk });
    } else {
      queue.push(chunk);
    }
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

  return { response, pushLine, close };
}

const DEFAULTS = {
  collectorUrl: "http://localhost:9308",
  cortexUrl: "http://localhost:9312",
  wsUrl: "ws://localhost:9308/ws/tail",
  apiKey: "",
  activeCollector: "",
  activeEnvironment: "all" as const,
};

function renderLiveTail() {
  return render(
    <MemoryRouter>
      <LiveTailView />
    </MemoryRouter>
  );
}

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
      const alert = screen.getByRole("alert");
      expect(within(alert).getByText("Live tail connection failed")).toBeTruthy();
      expect(within(alert).getByText("HTTP 401: Unauthorized")).toBeTruthy();
      expect(within(alert).getByText("Endpoint: /tail (NDJSON)")).toBeTruthy();
      expect(within(alert).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
        "/settings"
      );
    });

    const alert = screen.getByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: /reconnect/i }));

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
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
      expect(screen.getByRole("alert").textContent).toContain("HTTP 403: Forbidden");
    });

    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /reconnect/i }));

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain("Failed to fetch");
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
      const alert = screen.getByRole("alert");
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
    expect(screen.queryByRole("alert")).toBeNull();

    // Trigger a reconnect that fails with 401 while buffered events are present.
    fireEvent.change(screen.getByPlaceholderText("Filter by service..."), {
      target: { value: "checkout" },
    });

    await waitFor(() => {
      expect(screen.getByText("order.created")).toBeTruthy();
      const banner = screen.getByRole("alert");
      expect(within(banner).getByText("HTTP 401: Unauthorized")).toBeTruthy();
      expect(within(banner).getByRole("button", { name: /reconnect/i })).toBeTruthy();
      expect(within(banner).getByRole("link", { name: /check settings/i }).getAttribute("href")).toBe(
        "/settings"
      );
    });

    // Dismissing the banner hides it while keeping buffered events visible.
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /dismiss error/i }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("order.created")).toBeTruthy();

    stream.close();
  });
});
