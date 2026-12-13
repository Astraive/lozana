import type { ProxyOptions } from "vite";

type HeaderSink = { setHeader(name: string, value: string): void };
type ProxyResLike = { headers?: Record<string, string | string[] | undefined> };
type FlushableResponse = { headersSent?: boolean; flushHeaders?: () => void };

export interface CollectorProxyOptions {
  ws?: boolean;
}

/**
 * Builds a collector proxy whose Authorization header is attached in the Node
 * process. The key is never read from Vite's client-exposed env, so it cannot
 * be inlined into the browser bundle.
 */
export function createCollectorProxyConfig(
  target: string,
  apiKey?: string,
  options: CollectorProxyOptions = {}
): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    ...(options.ws ? { ws: true } : {}),
    configure(proxy) {
      const events = proxy as unknown as {
        on(event: "proxyReq" | "proxyReqWs", listener: (proxyReq: HeaderSink) => void): void;
        on(
          event: "proxyRes",
          listener: (proxyRes: ProxyResLike, req: unknown, res: FlushableResponse) => void
        ): void;
      };
      // Streaming endpoints like /tail send 200 OK headers with no initial body
      // when there is no history. Flush headers after http-proxy writes them so
      // browser fetch() resolves immediately instead of waiting for the first event.
      events.on("proxyRes", (proxyRes, _req, res) => {
        const contentType = String(proxyRes.headers?.["content-type"] ?? "").toLowerCase();
        if (
          contentType.includes("application/x-ndjson") ||
          contentType.includes("text/event-stream")
        ) {
          queueMicrotask(() => {
            if (!res.headersSent) {
              res.flushHeaders?.();
            }
          });
        }
      });
      if (!apiKey) return;
      const attachAuth = (proxyReq: HeaderSink) => {
        proxyReq.setHeader("Authorization", `Bearer ${apiKey}`);
      };
      events.on("proxyReq", attachAuth);
      if (options.ws) {
        events.on("proxyReqWs", attachAuth);
      }
    },
  };
}
