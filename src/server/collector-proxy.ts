import type { ProxyOptions } from "vite";

type HeaderSink = { setHeader(name: string, value: string): void };

/**
 * Builds a collector proxy whose Authorization header is attached in the Node
 * process. The key is never read from Vite's client-exposed env, so it cannot
 * be inlined into the browser bundle.
 */
export function createCollectorProxyConfig(
  target: string,
  apiKey?: string,
  options?: { ws?: boolean }
): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    ...(options?.ws ? { ws: true } : {}),
    configure(proxy) {
      if (!apiKey) return;
      const events = proxy as unknown as {
        on(event: "proxyReq" | "proxyReqWs", listener: (proxyReq: HeaderSink) => void): void;
      };
      const attachAuth = (proxyReq: HeaderSink) => {
        proxyReq.setHeader("Authorization", `Bearer ${apiKey}`);
      };
      events.on("proxyReq", attachAuth);
      events.on("proxyReqWs", attachAuth);
    },
  };
}
