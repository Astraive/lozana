import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FALLBACK_COLLECTOR_URL,
  FALLBACK_WS_URL,
  getDefaultCollectorUrl,
  getDefaultWsUrl,
} from "@/lib/api/endpoint-policy";
import { getCollectorUrl, getWebSocketUrl } from "@/lib/api/client";
import { useAppStore } from "@/stores/app.store";

describe("same-origin default endpoints", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to window.location.origin and matching ws:// /ws/tail on http origins", () => {
    vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });

    expect(getDefaultCollectorUrl()).toBe("http://localhost:3000");
    expect(getDefaultWsUrl()).toBe("ws://localhost:3000/ws/tail");
  });

  it("defaults to window.location.origin and matching wss:// /ws/tail on https origins", () => {
    vi.stubGlobal("window", { location: { origin: "https://lozana.example.com:8443" } });

    expect(getDefaultCollectorUrl()).toBe("https://lozana.example.com:8443");
    expect(getDefaultWsUrl()).toBe("wss://lozana.example.com:8443/ws/tail");
  });

  it("falls back to localhost:9308 when window is unavailable", () => {
    vi.stubGlobal("window", undefined);

    expect(getDefaultCollectorUrl()).toBe(FALLBACK_COLLECTOR_URL);
    expect(getDefaultWsUrl()).toBe(FALLBACK_WS_URL);
  });

  it("uses same-origin defaults on resetConnectionDefaults and invalid stored URL fallback", () => {
    const noopStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    vi.stubGlobal("window", { location: { origin: "http://localhost:8080" } });
    vi.stubGlobal("localStorage", noopStorage);
    vi.stubGlobal("sessionStorage", noopStorage);

    useAppStore.getState().resetConnectionDefaults();
    expect(useAppStore.getState().collectorUrl).toBe("http://localhost:8080");
    expect(useAppStore.getState().wsUrl).toBe("ws://localhost:8080/ws/tail");
    expect(getCollectorUrl()).toBe("http://localhost:8080");
    expect(getWebSocketUrl()).toBe("ws://localhost:8080/ws/tail");

    useAppStore.setState({ collectorUrl: "javascript:alert(1)", wsUrl: "javascript:alert(1)" });
    expect(getCollectorUrl()).toBe("http://localhost:8080");
    expect(getWebSocketUrl()).toBe("ws://localhost:8080/ws/tail");
  });
});
