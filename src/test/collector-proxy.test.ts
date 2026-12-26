import { describe, it, expect } from "vitest";
import { createCollectorProxyConfig } from "../server/collector-proxy";

type HeaderSink = { setHeader(name: string, value: string): void };
type IncomingReqLike = { headers?: Record<string, string | string[] | undefined> };
type ProxyListener = (proxyReq: HeaderSink, req?: IncomingReqLike) => void;

function invokeProxyEvent(
  config: ReturnType<typeof createCollectorProxyConfig>,
  eventName: "proxyReq" | "proxyReqWs",
  req?: IncomingReqLike
): Record<string, string> {
  const headers: Record<string, string> = {};
  const listeners: ProxyListener[] = [];
  const fakeProxy = {
    on(event: string, listener: ProxyListener) {
      if (event === eventName) listeners.push(listener);
    },
  };

  config.configure?.(fakeProxy as never, {} as never);
  for (const listener of listeners) {
    listener(
      {
        setHeader: (name, value) => {
          headers[name] = value;
        },
      },
      req
    );
  }
  return headers;
}

describe("createCollectorProxyConfig origin normalization", () => {
  it("rewrites Origin to collector target origin on proxyReqWs for same-origin Vite requests without an API key", () => {
    const config = createCollectorProxyConfig("http://127.0.0.1:9308", undefined, { ws: true });
    const headers = invokeProxyEvent(config, "proxyReqWs", {
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
      },
    });
    expect(headers).toEqual({ Origin: "http://127.0.0.1:9308" });
  });

  it("rewrites Origin and attaches Authorization on both proxyReq and proxyReqWs for same-origin Vite requests", () => {
    const config = createCollectorProxyConfig("http://localhost:9308/api", "lz_secret", { ws: true });
    const req: IncomingReqLike = {
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
    };
    expect(invokeProxyEvent(config, "proxyReq", req)).toEqual({
      Authorization: "Bearer lz_secret",
      Origin: "http://localhost:9308",
    });
    expect(invokeProxyEvent(config, "proxyReqWs", req)).toEqual({
      Authorization: "Bearer lz_secret",
      Origin: "http://localhost:9308",
    });
  });

  it("does not rewrite Origin for cross-origin requests hitting the Vite dev server", () => {
    const config = createCollectorProxyConfig("http://127.0.0.1:9308", undefined, { ws: true });
    const req: IncomingReqLike = {
      headers: {
        host: "127.0.0.1:3000",
        origin: "https://evil.example",
      },
    };
    expect(invokeProxyEvent(config, "proxyReq", req)).toEqual({});
    expect(invokeProxyEvent(config, "proxyReqWs", req)).toEqual({});
  });

  it("does not synthesize an Origin header when the incoming request has none", () => {
    const config = createCollectorProxyConfig("http://127.0.0.1:9308", undefined, { ws: true });
    const req: IncomingReqLike = {
      headers: {
        host: "127.0.0.1:3000",
      },
    };
    expect(invokeProxyEvent(config, "proxyReq", req)).toEqual({});
    expect(invokeProxyEvent(config, "proxyReqWs", req)).toEqual({});
  });
});
