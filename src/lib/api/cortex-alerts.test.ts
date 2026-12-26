// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EndpointValidationError } from "./endpoint-policy";

const mockClient = vi.hoisted(() => ({
  cortexUrl: "http://localhost:9312",
  cortexApiKey: "",
  postCortexJSON: vi.fn(),
}));

vi.mock("./client", () => ({
  getCortexUrl: () => mockClient.cortexUrl,
  getCortexApiKey: () => mockClient.cortexApiKey,
  postCortexJSON: (...args: unknown[]) => mockClient.postCortexJSON(...args),
  fetchCortexJSON: vi.fn(),
  putCortexJSON: vi.fn(),
  deleteCortexJSON: vi.fn(),
}));

import {
  buildCortexAlertsWebSocketUrl,
  buildCortexWebSocketProtocols,
  subscribeCortexAlerts,
  type CortexAlertWSMessage,
} from "./cortex-alerts";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((evt: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  mockClient.cortexUrl = "http://localhost:9312";
  mockClient.cortexApiKey = "";
  mockClient.postCortexJSON.mockReset();
  MockWebSocket.instances = [];
  vi.stubGlobal("WebSocket", MockWebSocket);
});

afterEach(() => {
  delete process.env.VITE_LOZANA_ALLOWED_ORIGINS;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("subscribeCortexAlerts", () => {
  it("connects directly without minting a ticket when no API key is configured", () => {
    const received: CortexAlertWSMessage[] = [];
    const unsubscribe = subscribeCortexAlerts((msg) => received.push(msg));

    expect(mockClient.postCortexJSON).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(1);
    const socket = MockWebSocket.instances[0]!;
    expect(socket.url).toBe("ws://localhost:9312/ws");
    expect(socket.url).not.toContain("api_key");
    expect(socket.protocols).toEqual(["loza.cortex.v1"]);

    socket.onopen?.();
    expect(socket.sent).toEqual([JSON.stringify({ action: "subscribe_alerts" })]);

    socket.onmessage?.({
      data: JSON.stringify({
        type: "alert_update",
        data: { event: "monitor_updated", monitor_id: "mon-1" },
      }),
    });
    expect(received).toEqual([{ event: "monitor_updated", monitor: undefined, monitorId: "mon-1", evaluation: undefined }]);

    unsubscribe();
    expect(socket.closed).toBe(true);
  });

  it("mints a short-lived ticket and passes it via Sec-WebSocket-Protocol when an API key exists", async () => {
    process.env.VITE_LOZANA_ALLOWED_ORIGINS = "https://cortex.example.com";
    mockClient.cortexUrl = "https://cortex.example.com";
    mockClient.cortexApiKey = "sk-cortex-secret";
    const ticket = "lz_wst_test-ticket-123";
    mockClient.postCortexJSON.mockResolvedValue({ ticket, expires_in_seconds: 30 });

    const unsubscribe = subscribeCortexAlerts(() => {});

    expect(mockClient.postCortexJSON).toHaveBeenCalledTimes(1);
    const [path, body, init] = mockClient.postCortexJSON.mock.calls[0] as [
      string,
      unknown,
      { signal?: AbortSignal },
    ];
    expect(path).toBe("/ws/ticket");
    expect(body).toEqual({});
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.signal?.aborted).toBe(false);

    // Wait for the ticket promise to resolve and open the socket.
    await Promise.resolve();
    await Promise.resolve();

    expect(MockWebSocket.instances).toHaveLength(1);
    const socket = MockWebSocket.instances[0]!;
    expect(socket.url).toBe("wss://cortex.example.com/ws");
    expect(socket.url).not.toContain("api_key");
    expect(socket.url).not.toContain("sk-cortex-secret");
    expect(socket.protocols).toEqual(buildCortexWebSocketProtocols(ticket));
    expect(socket.protocols).toEqual([
      "loza.cortex.v1",
      "loza.auth.v1.bHpfd3N0X3Rlc3QtdGlja2V0LTEyMw",
    ]);

    unsubscribe();
    expect(socket.closed).toBe(true);
  });

  it("rejects plaintext non-loopback Cortex URLs with EndpointValidationError when an API key is set", () => {
    process.env.VITE_LOZANA_ALLOWED_ORIGINS = "http://cortex.example.com";
    mockClient.cortexUrl = "http://cortex.example.com";
    mockClient.cortexApiKey = "sk-cortex-secret";

    expect(() => subscribeCortexAlerts(() => {})).toThrow(EndpointValidationError);
    expect(mockClient.postCortexJSON).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("rejects plaintext ws:// non-loopback URLs when TLS is required", () => {
    process.env.VITE_LOZANA_ALLOWED_ORIGINS = "http://cortex.example.com";
    expect(() => buildCortexAlertsWebSocketUrl("ws://cortex.example.com", true)).toThrow(
      EndpointValidationError,
    );
  });

  it("aborts the in-flight ticket request and never opens a socket if cleaned up early", async () => {
    mockClient.cortexUrl = "http://localhost:9312";
    mockClient.cortexApiKey = "sk-cortex-secret";

    let resolveTicket!: (value: { ticket: string }) => void;
    let capturedSignal: AbortSignal | undefined;
    mockClient.postCortexJSON.mockImplementation(
      (_path: string, _body: unknown, init?: { signal?: AbortSignal }) => {
        capturedSignal = init?.signal;
        return new Promise<{ ticket: string }>((resolve) => {
          resolveTicket = resolve;
        });
      },
    );

    const unsubscribe = subscribeCortexAlerts(() => {});
    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal?.aborted).toBe(false);

    // Cleanup runs before POST /ws/ticket settles.
    unsubscribe();
    expect(capturedSignal?.aborted).toBe(true);

    // Even if the mocked promise later resolves, no orphan socket may open.
    resolveTicket({ ticket: "lz_wst_late-ticket" });
    await Promise.resolve();
    await Promise.resolve();

    expect(MockWebSocket.instances).toHaveLength(0);
  });
});
