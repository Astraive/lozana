import type { ProxyOptions } from "vite";

type HeaderSink = { setHeader(name: string, value: string): void };
type IncomingReqLike = { headers?: Record<string, string | string[] | undefined> };
type ProxyResLike = { headers?: Record<string, string | string[] | undefined> };
type FlushableResponse = { headersSent?: boolean; flushHeaders?: () => void };

export interface CollectorProxyOptions {
  ws?: boolean;
}

function parseHttpOrigin(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return typeof value === "string" ? value : "";
}

function isSameOriginToHost(originHeader: string, hostHeader: string): boolean {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return parsed.host.toLowerCase() === hostHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Builds a collector proxy whose Authorization header is attached in the Node
 * process. The key is never read from Vite's client-exposed env, so it cannot
 * be inlined into the browser bundle. Same-origin requests from the Vite dev
 * server also have their Origin header normalized to the collector target
 * origin so WebSocket upgrades match the rewritten Host header.
 */
export function createCollectorProxyConfig(
  target: string,
  apiKey?: string,
  options: CollectorProxyOptions = {}
): ProxyOptions {
  const targetOrigin = parseHttpOrigin(target);

  return {
    target,
    changeOrigin: true,
    ...(options.ws ? { ws: true } : {}),
    configure(proxy) {
      const events = proxy as unknown as {
        on(
          event: "proxyReq" | "proxyReqWs",
          listener: (proxyReq: HeaderSink, req?: IncomingReqLike) => void
        ): void;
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

      const prepareRequest = (proxyReq: HeaderSink, req?: IncomingReqLike) => {
        if (apiKey) {
          proxyReq.setHeader("Authorization", `Bearer ${apiKey}`);
        }
        if (targetOrigin && req?.headers) {
          const origin = firstHeaderValue(req.headers.origin ?? req.headers.Origin).trim();
          const host = firstHeaderValue(req.headers.host ?? req.headers.Host).trim();
          if (origin && host && isSameOriginToHost(origin, host)) {
            proxyReq.setHeader("Origin", targetOrigin);
          }
        }
      };

      events.on("proxyReq", prepareRequest);
      if (options.ws) {
        events.on("proxyReqWs", prepareRequest);
      }
    },
  };
}
