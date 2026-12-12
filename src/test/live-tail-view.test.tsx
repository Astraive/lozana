// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("LiveTailView", () => {
  beforeEach(() => {
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "lz_sec_live_kadmin_testsecret",
      activeCollector: "",
      activeEnvironment: "production",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "",
      activeEnvironment: "all",
    });
  });

  it("defaults to NDJSON /tail, shows /tail (NDJSON) endpoint, and streams events", async () => {
    const stream = createControlledNdjsonResponse();
    const fetchMock = vi.fn(async () => stream.response);
    vi.stubGlobal("fetch", fetchMock);

    render(<LiveTailView />);

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
    });

    expect(screen.getByText("Endpoint: /tail (NDJSON)")).toBeTruthy();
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

    render(<LiveTailView />);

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

  it("displays an inline role=alert error banner on 401 and clears it after Reconnect succeeds", async () => {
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

    render(<LiveTailView />);

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("HTTP 401: Unauthorized");
    });

    const reconnectButton = screen.getByRole("button", { name: /reconnect/i });
    fireEvent.click(reconnectButton);

    await waitFor(() => {
      expect(screen.getByText("connected")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    stream.close();
  });

  it("displays an inline role=alert error banner on 403 and network failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: "Forbidden",
      } as unknown as Response)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    render(<LiveTailView />);

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain("HTTP 403: Forbidden");
    });

    fireEvent.click(screen.getByRole("button", { name: /reconnect/i }));

    await waitFor(() => {
      expect(screen.getByText("error")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain("Failed to fetch");
    });
  });
});
