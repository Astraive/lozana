import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  RingBuffer,
  LiveStreamClient,
  buildTailNdjsonUrl,
  MAX_NDJSON_LINE_BYTES,
  buildTailWebSocketUrl,
  buildWebSocketProtocols,
  getEventSearchJson,
  getEventSearchTextLower,
  type StreamConnectionStatus,
  type StreamStats,
  shouldReconnectForFilters,
} from "@/lib/api/streaming";
import type { LozaEvent } from "@/types/event";
import {
  compileSafeRegex,
  isPotentiallyUnsafeRegex,
  MAX_REGEX_PATTERN_LENGTH,
} from "@/lib/api/safe-regex";
import { useAppStore } from "@/stores/app.store";

describe("Streaming RingBuffer", () => {
  it("pushes items up to capacity without dropping", () => {
    const ring = new RingBuffer<string>(5);
    expect(ring.getSize()).toBe(0);

    const dropped1 = ring.push("item-1");
    const dropped2 = ring.push("item-2");
    const dropped3 = ring.push("item-3");

    expect(dropped1).toBe(false);
    expect(dropped2).toBe(false);
    expect(dropped3).toBe(false);
    expect(ring.getSize()).toBe(3);
    expect(ring.toArray()).toEqual(["item-1", "item-2", "item-3"]);
  });

  it("overwrites oldest item when full and reports dropped=true", () => {
    const ring = new RingBuffer<number>(3);
    ring.push(1);
    ring.push(2);
    ring.push(3);

    expect(ring.getSize()).toBe(3);
    expect(ring.toArray()).toEqual([1, 2, 3]);

    const dropped = ring.push(4);
    expect(dropped).toBe(true);
    expect(ring.getSize()).toBe(3);
    expect(ring.toArray()).toEqual([2, 3, 4]);

    ring.push(5);
    expect(ring.toArray()).toEqual([3, 4, 5]);
  });

  it("resizes capacity preserving latest items", () => {
    const ring = new RingBuffer<string>(3);
    ring.push("a");
    ring.push("b");
    ring.push("c");

    ring.setCapacity(5);
    expect(ring.getCapacity()).toBe(5);
    expect(ring.getSize()).toBe(3);
    expect(ring.toArray()).toEqual(["a", "b", "c"]);

    ring.push("d");
    ring.push("e");
    expect(ring.toArray()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("clears all items cleanly", () => {
    const ring = new RingBuffer<string>(5);
    ring.push("x");
    ring.push("y");

    ring.clear();
    expect(ring.getSize()).toBe(0);
    expect(ring.toArray()).toEqual([]);
  });
});

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols: string[]
  ) {
    FakeWebSocket.instances.push(this);
  }

  close(): void {}

  message(data: string): void {
    this.onmessage?.({ data });
  }

  open(): void {
    this.onopen?.();
  }

  closeFromServer(): void {
    this.onclose?.();
  }
}

afterEach(() => {
  FakeWebSocket.instances = [];
  vi.unstubAllGlobals();
  useAppStore.setState({ apiKey: "" });
});

describe("WebSocket tail contract", () => {
  it("uses the configured endpoint with canonical scoped routing and request metadata", () => {
    expect(
      buildTailWebSocketUrl(
        "ws://localhost:9308/tail",
        "edge/us",
        "production",
        { service: "checkout", kind: "log" }
      )
    ).toBe(
      "ws://localhost:9308/collectors/edge%2Fus/ws/tail?service=checkout&kind=log&environment=production"
    );
  });

  it("rejects plaintext non-loopback tail URLs when a key is configured", () => {
    useAppStore.setState({ apiKey: "lz_sec_live_key" });
    expect(() =>
      buildTailWebSocketUrl("ws://collector.example.com/ws/tail", "", "all", {})
    ).toThrow(/https:\/\/ or wss:\/\//);
    expect(() =>
      buildTailWebSocketUrl("ws://localhost:9308/ws/tail", "", "all", {})
    ).not.toThrow();
  });

  it("encodes only an explicit short-lived ticket in WebSocket subprotocols", () => {
    expect(buildWebSocketProtocols()).toEqual(["loza.tail.v1"]);
    expect(buildWebSocketProtocols().join(" ")).not.toContain("loza.auth.v1.");
    const protocols = buildWebSocketProtocols("lz_wst_ticket123");
    expect(protocols[0]).toBe("loza.tail.v1");
    expect(protocols[1]).toBe("loza.auth.v1." + btoa("lz_wst_ticket123").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""));
  });

  it("fetches a short-lived ticket over HTTP(S) and never places the raw API key in subprotocols", async () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ticket: "lz_wst_single_use_unscoped" }),
    } as Response);
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl: "wss://localhost:9308/ws/tail",
      apiKey: "lz_secret_ws_key",
      activeCollector: "",
      activeEnvironment: "production",
    });
    const client = new LiveStreamClient();

    client.connect(true);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9308/ws/ticket",
      expect.objectContaining({ method: "POST" })
    );
    const ticketHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(ticketHeaders.get("Authorization")).toBe("Bearer lz_secret_ws_key");
    expect(ticketHeaders.get("X-Loza-Env")).toBe("production");
    expect(ticketHeaders.has("X-Loza-Collector")).toBe(false);

    const socket = FakeWebSocket.instances[0];
    expect(socket.protocols).toEqual(buildWebSocketProtocols("lz_wst_single_use_unscoped"));
    expect(socket.protocols.join(" ")).not.toContain("lz_secret_ws_key");
    client.disconnect();
  });

  it.each([
    ["ws://localhost:9308/ws/tail"],
    ["http://localhost:9308/ws/tail"],
  ])("allows loopback plaintext tail connections with a short-lived ticket when an API key is configured (%s)", async (wsUrl) => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ticket: "lz_wst_loopback_ticket" }),
    } as Response);
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl,
      apiKey: "lz_sec_live_key",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();

    client.connect(true);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9308/collectors/local/ws/ticket",
      expect.objectContaining({ method: "POST" })
    );
    const socket = FakeWebSocket.instances[0];
    expect(socket.url).toBe("ws://localhost:9308/collectors/local/ws/tail?environment=production");
    expect(socket.protocols).toEqual(buildWebSocketProtocols("lz_wst_loopback_ticket"));
    expect(socket.protocols.join(" ")).not.toContain("lz_sec_live_key");
    expect(client.getStatus()).toBe("connecting");
    client.disconnect();
  });

  it.each([
    ["ws://collector.example.com/ws/tail"],
    ["http://collector.example.com/ws/tail"],
  ])("refuses non-loopback plaintext tail connections when an API key is configured (%s)", (wsUrl) => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl,
      apiKey: "lz_sec_live_key",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    const errors: Array<string | undefined> = [];
    client.onStatus((status, error) => {
      if (status === "error") errors.push(error);
    });

    client.connect(true);

    // No socket may be opened for plaintext non-loopback endpoints with a key.
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(client.getStatus()).toBe("error");
    expect(errors[0]).toMatch(/https:\/\/ or wss:\/\//);
  });

  it("fetches a scoped ticket and opens a TLS-protected (wss://) canonical tail with concrete environment", async () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ticket: "lz_wst_scoped_ticket" }),
    } as Response);
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl: "wss://localhost:9308/ws/tail",
      apiKey: "lz_sec_live_key",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();

    client.connect(true);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9308/collectors/local/ws/ticket",
      expect.objectContaining({ method: "POST" })
    );
    const ticketHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(ticketHeaders.get("X-Loza-Env")).toBe("production");
    expect(ticketHeaders.has("X-Loza-Collector")).toBe(false);

    const socket = FakeWebSocket.instances[0];
    expect(socket.url).toBe("wss://localhost:9308/collectors/local/ws/tail?environment=production");
    expect(socket.protocols).toEqual(buildWebSocketProtocols("lz_wst_scoped_ticket"));
    expect(socket.protocols.join(" ")).not.toContain("lz_sec_live_key");
    client.disconnect();
  });

  it("ignores close callbacks from a replaced WebSocket", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();

    client.connect(true);
    const first = FakeWebSocket.instances[0];
    first.open();
    client.connect(true);
    const second = FakeWebSocket.instances[1];
    second.open();
    first.closeFromServer();

    expect(client.getStatus()).toBe("connected");
    client.disconnect();
  });

  it("applies changed service and level filters to active WebSocket events", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();
    client.setFilters({ service: "checkout", level: "error" });

    socket.message(
      JSON.stringify({
        event_id: "evt-match",
        timestamp: "2026-08-24T04:10:00Z",
        service: "checkout",
        level: "error",
      })
    );
    socket.message(
      JSON.stringify({
        event_id: "evt-service-miss",
        timestamp: "2026-08-24T04:10:01Z",
        service: "billing",
        level: "error",
      })
    );
    socket.message(
      JSON.stringify({
        event_id: "evt-level-miss",
        timestamp: "2026-08-24T04:10:02Z",
        service: "checkout",
        level: "info",
      })
    );

    expect(client.getEvents().map((event) => event.event_id)).toEqual(["evt-match"]);
    client.disconnect();
  });

  it("counts WebSocket payload bytes as UTF-8 bytes, not UTF-16 code units", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    const utf8Bytes = new TextEncoder();
    const payload = JSON.stringify({
      event_id: "evt-multibyte",
      timestamp: "2026-08-24T04:12:00Z",
      service: "🚀 checkout café",
    });
    const expectedBytes = utf8Bytes.encode(payload).byteLength;
    expect(expectedBytes).not.toBe(payload.length);

    socket.message(payload);

    expect(client.getStats().bytesReceived).toBe(expectedBytes);
    client.disconnect();
  });

  it("reports invalid regex filters without dropping valid events", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    expect(client.setFilters({ searchRegex: "[" })).toMatch(/regular expression/i);
    socket.message(
      JSON.stringify({
        event_id: "evt-valid",
        timestamp: "2026-08-24T04:11:00Z",
        service: "checkout",
      })
    );

    expect(client.getEvents().map((event) => event.event_id)).toEqual(["evt-valid"]);
    client.disconnect();
  });

  it("manual reconnect works after exhausting automatic retries", () => {
    const pending: Array<() => void> = [];
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn((fn: () => void) => {
        pending.push(fn);
        return pending.length;
      }),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    client.connect(true);

    // Drop the connection and run each scheduled retry until the backoff limit
    // is exhausted.
    for (let i = 0; i < 20 && client.getStatus() !== "disconnected"; i++) {
      const sockets = FakeWebSocket.instances;
      sockets[sockets.length - 1].closeFromServer();
      pending.pop()?.();
    }

    expect(client.getStatus()).toBe("disconnected");
    const socketsBefore = FakeWebSocket.instances.length;

    // An explicit reconnect clears the exhausted counter and opens a socket.
    client.reconnect();
    expect(client.getStatus()).toBe("connecting");
    expect(FakeWebSocket.instances.length).toBe(socketsBefore + 1);

    // A subsequent failure must schedule another retry, not stay dead.
    const socketsAfter = FakeWebSocket.instances;
    socketsAfter[socketsAfter.length - 1].closeFromServer();
    expect(client.getStatus()).toBe("reconnecting");
    expect(pending.length).toBe(1);

    client.disconnect();
  });
});

describe("Safe regex filters", () => {
  it("accepts ordinary patterns and reports invalid ones", () => {
    const { regex, error } = compileSafeRegex("error|warn");
    expect(error).toBeNull();
    expect(regex?.test("WARN")).toBe(true);
    expect(compileSafeRegex("[").error).toMatch(/regular expression/i);
  });

  it("rejects catastrophic-backtracking and oversized patterns", () => {
    for (const pattern of [
      "(a+)+$",
      "(a|aa)+$",
      "([a-zA-Z]+)*$",
      // Regression cases from review: bounded quantifier nested in a
      // quantified group, and longer overlapping alternations.
      "(a{1,3})+$",
      "(a|aaa)+$",
      "(ab|abcd)+$",
      // Semantic overlaps: classes/shorthands overlap literals, and case
      // folding under the `i` flag makes a and A equivalent.
      "([ab]|a)+$",
      "(a|[ab])+$",
      "(\\w|a)+$",
      "(a|\\w)+$",
      "(a|[a-c])+$",
      "(a|A)+$",
    ]) {
      expect(isPotentiallyUnsafeRegex(pattern)).toBe(true);
      expect(compileSafeRegex(pattern).error).toMatch(/complex/i);
    }
    expect(compileSafeRegex("a".repeat(MAX_REGEX_PATTERN_LENGTH + 1)).error).toMatch(/too long/i);
  });

  it("does not flag common benign patterns as unsafe", () => {
    expect(isPotentiallyUnsafeRegex("(?:error|warn)+")).toBe(false);
    expect(isPotentiallyUnsafeRegex(".*timeout.*")).toBe(false);
    expect(isPotentiallyUnsafeRegex("^\\d{2,4}$")).toBe(false);
  });

  it("rejects an unsafe regex via setFilters without dropping events", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
    const client = new LiveStreamClient();
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    expect(client.setFilters({ searchRegex: "(a+)+$" })).toMatch(/complex/i);
    socket.message(
      JSON.stringify({
        event_id: "evt-ok",
        timestamp: "2026-08-24T04:12:00Z",
        message: "aaaaaaaaaaaaaaaaaaaa",
      })
    );

    expect(client.getEvents().map((event) => event.event_id)).toEqual(["evt-ok"]);
    client.disconnect();
  });
});

function ndjsonResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const encoded = chunks.map((chunk) => encoder.encode(chunk));
  let index = 0;
  const body = {
    getReader() {
      return {
        async read() {
          if (index < encoded.length) {
            return { done: false as const, value: encoded[index++] };
          }
          return { done: true as const, value: undefined };
        },
        cancel() {},
      };
    },
  };
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    body,
  } as unknown as Response;
}

describe("NDJSON tail contract", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });
  });

  it("processes a trailing NDJSON line without a newline when the stream ends", async () => {
    const first = JSON.stringify({
      event_id: "evt-first",
      timestamp: "2026-08-24T05:00:00Z",
      service: "checkout",
    });
    const last = JSON.stringify({
      event_id: "evt-last",
      timestamp: "2026-08-24T05:00:01Z",
      service: "checkout",
    });
    // The final line has no trailing newline, so it stays in partialChunk until
    // the stream's done signal. It must still be delivered to subscribers.
    vi.stubGlobal("fetch", vi.fn(async () => ndjsonResponse([`${first}\n${last}`])));

    const client = new LiveStreamClient();
    const received: string[] = [];
    client.onEvent((event) => received.push(event.event_id));
    client.connect(false);

    await vi.waitFor(() => {
      expect(received).toEqual(["evt-first", "evt-last"]);
    });
    expect(client.getEvents().map((event) => event.event_id)).toEqual(["evt-first", "evt-last"]);
    client.disconnect();
  });

  it("ignores a whitespace-only trailing fragment without emitting an event", async () => {
    const first = JSON.stringify({
      event_id: "evt-only",
      timestamp: "2026-08-24T05:01:00Z",
    });
    vi.stubGlobal("fetch", vi.fn(async () => ndjsonResponse([`${first}\n   `])));

    const client = new LiveStreamClient();
    client.connect(false);

    await vi.waitFor(() => {
      expect(client.getEvents()).toHaveLength(1);
    });
    expect(client.getEvents().map((event) => event.event_id)).toEqual(["evt-only"]);
    client.disconnect();
  });

  it("builds NDJSON tail URLs for both same-origin Vite proxy and direct collector targets", () => {
    expect(buildTailNdjsonUrl("http://localhost:3000", "", { service: "api", level: "warn" })).toBe(
      "http://localhost:3000/tail?service=api&level=warn"
    );
    expect(buildTailNdjsonUrl("http://localhost:9308/", "edge/us", { kind: "log" })).toBe(
      "http://localhost:9308/collectors/edge%2Fus/tail?kind=log"
    );
  });

  it("exposes active transport and endpoint metadata via getTransport()", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    vi.stubGlobal("WebSocket", FakeWebSocket);

    useAppStore.setState({ activeCollector: "" });
    const client = new LiveStreamClient();
    expect(client.getTransport()).toEqual({
      transport: "ndjson",
      endpoint: "/tail",
      label: "/tail (NDJSON)",
    });

    client.connect(false);
    expect(client.getTransport()).toEqual({
      transport: "ndjson",
      endpoint: "/tail",
      label: "/tail (NDJSON)",
    });

    client.connect(true);
    expect(client.getTransport()).toEqual({
      transport: "websocket",
      endpoint: "/ws/tail",
      label: "/ws/tail (WebSocket)",
    });

    useAppStore.setState({ activeCollector: "edge-1" });
    expect(client.getTransport()).toEqual({
      transport: "websocket",
      endpoint: "/collectors/edge-1/ws/tail",
      label: "/collectors/edge-1/ws/tail (WebSocket)",
    });

    client.connect(false);
    expect(client.getTransport()).toEqual({
      transport: "ndjson",
      endpoint: "/collectors/edge-1/tail",
      label: "/collectors/edge-1/tail (NDJSON)",
    });

    client.disconnect();
  });

  it("sends Authorization and X-Loza-Env headers and omits X-Loza-Collector on NDJSON requests", () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      apiKey: "lz_sec_live_kadmin_secret",
      activeCollector: "edge-1",
      activeEnvironment: "production",
    });

    const client = new LiveStreamClient();
    client.connect(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:9308/collectors/edge-1/tail");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer lz_sec_live_kadmin_secret",
      "X-Loza-Env": "production",
    });
    expect(init.headers).not.toHaveProperty("X-Loza-Collector");
    client.disconnect();
  });

  it("preserves error status and message on 401, 403, and network errors", async () => {
    const statuses: Array<{ status: StreamConnectionStatus; error?: string }> = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: "Forbidden",
      } as unknown as Response)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const client = new LiveStreamClient();
    client.onStatus((status, error) => statuses.push({ status, error }));

    client.connect(false);
    await vi.waitFor(() => {
      expect(client.getStatus()).toBe("error");
    });
    expect(statuses.at(-1)).toEqual({ status: "error", error: "HTTP 401: Unauthorized" });

    client.reconnect();
    await vi.waitFor(() => {
      expect(statuses.at(-1)?.error).toBe("HTTP 403: Forbidden");
    });
    expect(client.getStatus()).toBe("error");

    client.reconnect();
    await vi.waitFor(() => {
      expect(statuses.at(-1)?.error).toBe("Failed to fetch");
    });
    expect(client.getStatus()).toBe("error");

    client.disconnect();
  });

  it("drops oversized NDJSON lines exceeding 1 MiB across chunks without closing the stream", async () => {
    const oversizedPart1 = "x".repeat(Math.floor(MAX_NDJSON_LINE_BYTES * 0.6));
    const oversizedPart2 = "y".repeat(Math.floor(MAX_NDJSON_LINE_BYTES * 0.6));
    const validAfter = JSON.stringify({
      event_id: "evt-after-oversized",
      timestamp: "2026-08-24T05:02:00Z",
      service: "checkout",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ndjsonResponse([oversizedPart1, `${oversizedPart2}\n${validAfter}\n`])
      )
    );

    const client = new LiveStreamClient();
    const received: string[] = [];
    client.onEvent((event) => received.push(event.event_id));
    client.connect(false);

    await vi.waitFor(() => {
      expect(received).toEqual(["evt-after-oversized"]);
    });
    expect(client.getStats().droppedCount).toBe(1);
    expect(client.getEvents().map((event) => event.event_id)).toEqual([
      "evt-after-oversized",
    ]);
    client.disconnect();
  });

  it("drops a single-chunk oversized NDJSON line and still delivers subsequent valid lines", async () => {
    const oversizedSingle = `${"z".repeat(MAX_NDJSON_LINE_BYTES + 128)}\n`;
    const validEvent = JSON.stringify({
      event_id: "evt-survives",
      timestamp: "2026-08-24T05:03:00Z",
      service: "billing",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ndjsonResponse([`${oversizedSingle}${validEvent}\n`]))
    );

    const client = new LiveStreamClient();
    client.connect(false);

    await vi.waitFor(() => {
      expect(client.getEvents()).toHaveLength(1);
    });
    expect(client.getStats().droppedCount).toBe(1);
    expect(client.getEvents()[0]?.event_id).toBe("evt-survives");
    client.disconnect();
  });
});

describe("Live stream buffer capacity stats", () => {
  it("exposes configured capacity separately from the live buffer size and updates it reactively", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });

    const client = new LiveStreamClient(1000);
    const emitted: StreamStats[] = [];
    client.onStats((stats) => emitted.push(stats));

    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    // Live events make bufferSize diverge from the configured capacity. Before the
    // fix the capacity selector bound to this live count, matching no <option>.
    for (let i = 0; i < 3; i++) {
      socket.message(
        JSON.stringify({
          event_id: `evt-${i}`,
          timestamp: "2026-08-24T04:12:00Z",
          service: "checkout",
        })
      );
    }

    expect(client.getStats().bufferSize).toBe(3);
    // The bound value is a real selector option and is not the live event count.
    expect(client.getStats().bufferCapacity).toBe(1000);

    client.setCapacity(5000);
    expect(client.getStats().bufferCapacity).toBe(5000);
    expect(client.getStats().bufferSize).toBe(3);
    // setCapacity emits stats, so a bound React component re-renders with the new value.
    expect(emitted[emitted.length - 1]?.bufferCapacity).toBe(5000);

    client.disconnect();
  });
});

describe("Filter-change reconnect", () => {
  it("reconnects only when server-side filters change", () => {
    const initial = { service: undefined, level: undefined };
    expect(shouldReconnectForFilters(null, initial)).toBe(false); // initial mount
    expect(shouldReconnectForFilters(initial, { service: "checkout" })).toBe(true);
    expect(
      shouldReconnectForFilters(
        { service: "checkout", level: undefined },
        { service: "checkout", level: "error" }
      )
    ).toBe(true);
    expect(
      shouldReconnectForFilters({ service: "checkout", level: "error" }, { service: "checkout", level: "error" })
    ).toBe(false);
    // searchRegex is client-only, so changing it must not reconnect.
    expect(
      shouldReconnectForFilters(
        { service: "checkout", level: "error", searchRegex: "err" },
        { service: "checkout", level: "error", searchRegex: "warn" }
      )
    ).toBe(false);
  });

  it("applies changed server filters to a freshly opened stream", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });

    const filterClient = new LiveStreamClient();
    filterClient.connect(true);

    // Mirror LiveTailView's filter effect: the first application records the
    // baseline without reconnecting; a later change reopens the stream.
    const initial = { service: "checkout" };
    filterClient.setFilters(initial);

    const next = { service: "billing", level: "error" };
    filterClient.setFilters(next);
    if (shouldReconnectForFilters(initial, next)) filterClient.reconnect();

    expect(FakeWebSocket.instances.length).toBe(2);
    expect(FakeWebSocket.instances[1].url).toContain("service=billing");
    expect(FakeWebSocket.instances[1].url).toContain("level=error");
    filterClient.disconnect();
  });
});

describe("Streaming search caching and visibility optimizations", () => {
  it("caches JSON serialization and lowercase text per event object", () => {
    const evt: LozaEvent = {
      schema_version: "v1",
      event_version: "v1",
      event_id: "evt-cache-1",
      timestamp: "2026-08-24T04:15:00Z",
      service: "CheckoutAPI",
      event: "OrderCreated",
      kind: "event",
      level: "info",
      outcome: "success",
      event_state: "finished",
      message: "Payment Captured",
    };

    const spy = vi.spyOn(JSON, "stringify");
    const firstJson = getEventSearchJson(evt);
    const secondJson = getEventSearchJson(evt);
    const firstLower = getEventSearchTextLower(evt);
    const secondLower = getEventSearchTextLower(evt);

    expect(firstJson).toBe(secondJson);
    expect(firstLower).toBe(firstJson.toLowerCase());
    expect(secondLower).toBe(firstLower);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("reuses cached serialization across processRawLine regex matching and downstream search helpers", () => {
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });

    const client = new LiveStreamClient();
    client.setFilters({ searchRegex: "checkout" });
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    const payload = JSON.stringify({
      event_id: "evt-regex-cached",
      timestamp: "2026-08-24T04:16:00Z",
      service: "checkout",
      level: "error",
      message: "Timeout",
    });

    const spy = vi.spyOn(JSON, "stringify");
    socket.message(payload);
    const [stored] = client.getEvents();
    expect(stored).toBeDefined();
    expect(getEventSearchJson(stored!)).toContain("evt-regex-cached");
    expect(getEventSearchTextLower(stored!)).toContain("timeout");
    expect(spy).toHaveBeenCalledTimes(0);
    spy.mockRestore();
    client.disconnect();
  });

  it("skips emitStats in startSpeedMeter when document.hidden is true while resetting secondWindowEvents", () => {
    const intervalTicks: Array<() => void> = [];
    vi.stubGlobal("window", {
      setInterval: vi.fn((fn: () => void) => {
        intervalTicks.push(fn);
        return 1;
      }),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    let hidden = true;
    vi.stubGlobal("document", {
      get hidden() {
        return hidden;
      },
    });
    useAppStore.setState({
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      activeCollector: "local",
      activeEnvironment: "all",
    });

    const client = new LiveStreamClient();
    const emitted: StreamStats[] = [];
    client.onStats((s) => emitted.push(s));
    client.connect(true);
    const socket = FakeWebSocket.instances[0];
    socket.open();

    socket.message(
      JSON.stringify({
        event_id: "evt-hidden-1",
        timestamp: "2026-08-24T04:17:00Z",
        service: "checkout",
        level: "info",
      })
    );
    socket.message(
      JSON.stringify({
        event_id: "evt-hidden-2",
        timestamp: "2026-08-24T04:17:01Z",
        service: "checkout",
        level: "info",
      })
    );

    // Tick while hidden: stats listeners are NOT notified, but secondWindowEvents resets.
    intervalTicks[0]?.();
    expect(emitted).toHaveLength(0);
    expect(client.getStats().eventsPerSecond).toBe(2);

    // Next tick while visible with no new events: eventsPerSecond should be 0 (window was reset).
    hidden = false;
    intervalTicks[0]?.();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.eventsPerSecond).toBe(0);

    client.disconnect();
  });
});
