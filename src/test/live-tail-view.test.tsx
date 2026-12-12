// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LiveTailView } from "@/components/live/LiveTailView";
import { buildWebSocketProtocols } from "@/lib/api/streaming";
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

function renderLiveTail() {
  return render(
    <MemoryRouter>
      <LiveTailView />
    </MemoryRouter>
  );
}

describe("LiveTailView error and status states", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    useAppStore.setState({ ...DEFAULTS });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useAppStore.setState({ ...DEFAULTS });
  });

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
