import { ApiError } from "./errors";
import { readStoredValue } from "../storage";
import {
  getDefaultCollectorUrl,
  getDefaultWsUrl,
  isRootRelativePath,
  validateEndpointUrl,
  type EndpointPurpose,
} from "./endpoint-policy";
import { useAppStore } from "@/stores/app.store";

const DEFAULT_TIMEOUT_MS = 30_000;

function generateRequestId(): string {
  return "req_" + Math.random().toString(36).substring(2, 11) + "_" + Date.now().toString(36);
}

const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

function normalizedOriginKey(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const port = url.port || (url.protocol === "https:" || url.protocol === "wss:" ? "443" : "80");
  return `${host}:${port}`;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "::ffff:127.0.0.1"
  );
}

/**
 * Origins that may be used as an HTTP endpoint. Same-origin, the build-time
 * configured service URLs and VITE_LOZANA_ALLOWED_ORIGINS are trusted; any
 * other non-loopback value written to localStorage is discarded.
 */
function allowedOriginKeys(): Set<string> {
  const keys = new Set<string>();
  const add = (value: string | null | undefined): void => {
    if (!value) return;
    try {
      keys.add(normalizedOriginKey(new URL(value)));
    } catch {
      // Ignore malformed entries.
    }
  };

  try {
    if (typeof window !== "undefined") add(window.location?.origin);
  } catch {
    // No browser location available.
  }
  add(import.meta.env.VITE_LOZANA_API_URL as string | undefined);
  add(import.meta.env.VITE_CORTEX_URL as string | undefined);
  for (const entry of String(
    (import.meta.env.VITE_LOZANA_ALLOWED_ORIGINS as string | undefined) ?? ""
  ).split(/[\s,]+/)) {
    add(entry);
  }
  return keys;
}

/** Validate/sanitize a configured HTTP base URL before it becomes a target. */
export function validateBaseUrl(rawUrl: string): URL {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("Endpoint URL is required");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    throw new Error("Protocol-relative endpoint URLs are not allowed");
  }
  if (isRootRelativePath(trimmed)) {
    return validateEndpointUrl(trimmed, { purpose: "http" });
  }
  const url = new URL(trimmed);
  if (!HTTP_PROTOCOLS.has(url.protocol)) {
    throw new Error(`Endpoint URL must use http or https; received ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new Error("Endpoint URL must not contain credentials");
  }
  if (!isLoopbackHost(url.hostname) && !allowedOriginKeys().has(normalizedOriginKey(url))) {
    throw new Error(`Endpoint origin ${normalizedOriginKey(url)} is not allowed`);
  }
  return url;
}

/**
 * Pick the first configured URL that passes policy. Values from localStorage
 * (or persisted store state) are untrusted, so an invalid entry is discarded
 * instead of being used as a request target.
 */
function resolveEndpoint(
  candidates: readonly (string | null | undefined)[],
  fallback: string,
  purpose: EndpointPurpose
): string {
  const requireTls = Boolean(getApiKey());
  for (const candidate of candidates) {
    if (!candidate) continue;
    const url = candidate.trim();
    try {
      const validated = validateEndpointUrl(url, { purpose, requireTls });
      return isRootRelativePath(url) ? validated.toString().replace(/\/+$/, "") : url;
    } catch {
      // Reject unsafe or malformed configuration.
    }
  }
  return fallback;
}

/** Bearer credentials may only be sent over TLS or to a local loopback host. */
export function isCredentialSafeTarget(baseUrl: string): boolean {
  try {
    const trimmed = baseUrl.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return false;
    const url = isRootRelativePath(trimmed)
      ? validateEndpointUrl(trimmed, { purpose: "http" })
      : new URL(trimmed);
    return url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
  } catch {
    return false;
  }
}

export function getCollectorUrl(): string {
  let storeUrl: string | null = null;
  try {
    storeUrl = useAppStore.getState().collectorUrl;
  } catch {
    // fallback outside react context
  }
  return resolveEndpoint(
    [
      storeUrl,
      typeof localStorage !== "undefined" ? localStorage.getItem("loza-collector-url") : null,
      import.meta.env.VITE_LOZANA_API_URL as string,
    ],
    getDefaultCollectorUrl(),
    "http"
  );
}

export function getCortexUrl(): string {
  let storeUrl: string | null = null;
  try {
    storeUrl = useAppStore.getState().cortexUrl;
  } catch {
    // fallback
  }
  return resolveEndpoint(
    [
      storeUrl,
      typeof localStorage !== "undefined" ? localStorage.getItem("loza-cortex-url") : null,
      import.meta.env.VITE_CORTEX_URL as string,
    ],
    "http://localhost:9312",
    "http"
  );
}

export function getWebSocketUrl(): string {
  let storeUrl: string | null = null;
  try {
    storeUrl = useAppStore.getState().wsUrl;
  } catch {
    // fallback outside react context
  }
  return resolveEndpoint(
    [
      storeUrl,
      typeof localStorage !== "undefined" ? localStorage.getItem("loza-ws-url") : null,
      import.meta.env.VITE_WS_URL as string,
      import.meta.env.VITE_LOZANA_WS_URL as string,
    ],
    getDefaultWsUrl(),
    "websocket"
  );
}

export function getActiveCollector(): string {
  try {
    return useAppStore.getState().activeCollector || "";
  } catch {
    return "";
  }
}

export const DEFAULT_COLLECTOR_ENVIRONMENT = "production";

export function resolveCollectorEnvironment(env = getActiveEnvironment()): string {
  const trimmed = env.trim();
  if (trimmed && trimmed !== "all") {
    return trimmed;
  }
  return DEFAULT_COLLECTOR_ENVIRONMENT;
}

export function getActiveEnvironment(): string {
  try {
    return useAppStore.getState().activeEnvironment || DEFAULT_COLLECTOR_ENVIRONMENT;
  } catch {
    return DEFAULT_COLLECTOR_ENVIRONMENT;
  }
}

/**
 * Single source of truth for the API key, shared by auth checks and all API
 * calls. This is a pure read: it never writes to or deletes from storage.
 */
export function getApiKey(): string {
  try {
    const storeKey = useAppStore.getState().apiKey;
    if (storeKey) return storeKey;
  } catch {
    // Store unavailable (e.g. outside React context / SSR); fall through.
  }
  return readStoredValue("loza-api-key", "session") ?? "";
}

/**
 * Cortex is a separate trust domain with its own credential. This key is
 * deliberately distinct from the collector key so collector secrets are never
 * forwarded to Cortex.
 */
export function getCortexApiKey(): string {
  try {
    const storeKey = useAppStore.getState().cortexApiKey;
    if (storeKey) return storeKey;
  } catch {
    // fallback
  }
  return (
    (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("loza-cortex-api-key") : null) || ""
  );
}

/**
 * Resolves scoped collector paths:
 * If activeCollector is "edge-1" and path is "/lql/query", returns "/collectors/edge-1/lql/query".
 * If path already starts with "/collectors/" or is unscoped/global like "/health", leaves it as is.
 */
export function resolveCollectorPath(path: string, collectorOverride?: string): string {
  const collector =
    collectorOverride !== undefined ? collectorOverride.trim() : getActiveCollector();
  if (!collector) {
    return path;
  }
  if (path.startsWith("/collectors/")) {
    return path;
  }
  // Scoped routes
  if (
    path.startsWith("/lql/query") ||
    path.startsWith("/lql/check") ||
    path.startsWith("/database") ||
    path.startsWith("/schema") ||
    path.startsWith("/status") ||
    path.startsWith("/events") ||
    path.startsWith("/error-groups") ||
    path.startsWith("/sinks") ||
    path.startsWith("/tail") ||
    path.startsWith("/ws/ticket")
  ) {
    return `/collectors/${encodeURIComponent(collector)}${path}`;
  }
  return path;
}

/** Headers shared by every JSON request (no credentials attached here). */
function buildBaseHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  if (init?.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-Request-Id", generateRequestId());
  return headers;
}

export interface CollectorConnectionTestOptions {
  url?: string;
  apiKey?: string;
  activeCollector?: string;
  activeEnvironment?: string;
}

export interface CortexConnectionTestOptions {
  url?: string;
  apiKey?: string;
}

/**
 * Collector-scoped headers. Only these may carry the collector API key and
 * the collector tenancy headers, and only to a validated collector target.
 */
function buildCollectorHeaders(
  init?: RequestInit,
  resolvedPath?: string,
  overrides?: CollectorConnectionTestOptions
): Headers {
  const headers = buildBaseHeaders(init);
  const effectiveKey =
    overrides?.apiKey !== undefined ? overrides.apiKey.trim() : getApiKey();
  const effectiveUrl = overrides?.url?.trim() || getCollectorUrl();
  if (effectiveKey) {
    // A bearer credential must never be attached to a plaintext remote URL.
    validateEndpointUrl(effectiveUrl, {
      purpose: "http",
      requireTls: Boolean(effectiveKey),
    });
    if (overrides?.url === undefined) {
      validateEndpointUrl(getCortexUrl(), { purpose: "http", requireTls: true });
      validateEndpointUrl(getWebSocketUrl(), { purpose: "websocket", requireTls: true });
    }
    headers.set("Authorization", `Bearer ${effectiveKey}`);
  }

  const env =
    overrides?.activeEnvironment !== undefined
      ? overrides.activeEnvironment
      : getActiveEnvironment();
  const collector =
    overrides?.activeCollector !== undefined
      ? overrides.activeCollector.trim()
      : getActiveCollector();
  const isCanonical = Boolean(resolvedPath?.startsWith("/collectors/") || collector);
  if (isCanonical) {
    headers.set("X-Loza-Env", resolveCollectorEnvironment(env));
  } else if (env && env !== "all") {
    headers.set("X-Loza-Env", env);
  }

  return headers;
}

/**
 * Cortex-scoped headers. Cortex is a different trust domain: the collector key
 * and collector tenancy headers MUST NOT be forwarded to it.
 */
function buildCortexHeaders(
  init?: RequestInit,
  overrides?: CortexConnectionTestOptions
): Headers {
  const headers = buildBaseHeaders(init);
  // A credential meant for the collector must never travel to Cortex.
  headers.delete("Authorization");

  const effectiveKey =
    overrides?.apiKey !== undefined ? overrides.apiKey.trim() : getCortexApiKey();
  const effectiveUrl = overrides?.url?.trim() || getCortexUrl();
  if (effectiveKey) {
    validateEndpointUrl(effectiveUrl, {
      purpose: "http",
      requireTls: Boolean(effectiveKey),
    });
    headers.set("Authorization", `Bearer ${effectiveKey}`);
  }

  return headers;
}

export async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  const signal = init?.signal;
  const abortRequest = () => controller.abort(signal?.reason);
  if (signal?.aborted) {
    abortRequest();
  } else {
    signal?.addEventListener("abort", abortRequest, { once: true });
  }

  const resolvedPath = resolveCollectorPath(path);
  const baseUrl = getCollectorUrl().replace(/\/+$/, "");

  try {
    const res = await fetch(`${baseUrl}${resolvedPath}`, {
      ...init,
      headers: buildCollectorHeaders(init, resolvedPath),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(body);
      } catch {
        parsedBody = body;
      }
      throw new ApiError(`HTTP ${res.status}: ${typeof parsedBody === "object" && parsedBody !== null && "error" in (parsedBody as Record<string, unknown>) ? String((parsedBody as Record<string, unknown>).error) : body}`, res.status, body);
    }
    return await res.json() as T;
  } finally {
    globalThis.clearTimeout(timeout);
    signal?.removeEventListener("abort", abortRequest);
  }
}

export async function postJSON<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  return fetchJSON<T>(path, {
    ...init,
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function putJSON<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  return fetchJSON<T>(path, {
    ...init,
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function collectorURL(): string {
  return getCollectorUrl();
}

/**
 * Cortex intelligence API client helpers
 */
export async function fetchCortexJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  const signal = init?.signal;
  const abortRequest = () => controller.abort(signal?.reason);
  if (signal?.aborted) {
    abortRequest();
  } else {
    signal?.addEventListener("abort", abortRequest, { once: true });
  }

  const baseUrl = getCortexUrl().replace(/\/+$/, "");

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: buildCortexHeaders(init),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new ApiError(`HTTP ${res.status}: ${body}`, res.status, body);
    }
    return await res.json() as T;
  } finally {
    globalThis.clearTimeout(timeout);
    signal?.removeEventListener("abort", abortRequest);
  }
}

export async function postCortexJSON<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  return fetchCortexJSON<T>(path, {
    ...init,
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function putCortexJSON<T>(path: string, body: unknown): Promise<T> {
  return fetchCortexJSON<T>(path, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export async function deleteCortexJSON<T>(path: string): Promise<T> {
  return fetchCortexJSON<T>(path, {
    method: "DELETE",
  });
}

export async function testCollectorConnection(
  optionsOrUrl?: string | CollectorConnectionTestOptions,
  extraOptions?: CollectorConnectionTestOptions
): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  error?: string;
}> {
  const start = performance.now();
  const options: CollectorConnectionTestOptions =
    typeof optionsOrUrl === "string"
      ? { ...extraOptions, url: optionsOrUrl }
      : (optionsOrUrl ?? {});
  // An explicit (unsaved draft) URL takes precedence over the saved setting.
  const baseUrl = (options.url?.trim() || getCollectorUrl()).replace(/\/+$/, "");
  const collector =
    options.activeCollector !== undefined ? options.activeCollector.trim() : getActiveCollector();
  const resolvedPath = resolveCollectorPath("/status", collector);
  try {
    const headers = buildCollectorHeaders(undefined, "/health", {
      ...options,
      url: baseUrl,
    });
    const res = await fetch(`${baseUrl}${resolvedPath}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: res.ok,
      status: res.status,
      latencyMs,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: false,
      status: 0,
      latencyMs,
      error: err instanceof Error ? err.message : "Connection failed",
    };
  }
}

export async function testCortexConnection(
  optionsOrUrl?: string | CortexConnectionTestOptions
): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  error?: string;
}> {
  const start = performance.now();
  const options: CortexConnectionTestOptions =
    typeof optionsOrUrl === "string" ? { url: optionsOrUrl } : (optionsOrUrl ?? {});
  // An explicit (unsaved draft) URL takes precedence over the saved setting.
  const baseUrl = (options.url?.trim() || getCortexUrl()).replace(/\/+$/, "");
  try {
    const headers = buildCortexHeaders(undefined, {
      ...options,
      url: baseUrl,
    });
    // Try healthz or root
    const res = await fetch(`${baseUrl}/healthz`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: res.ok,
      status: res.status,
      latencyMs,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: false,
      status: 0,
      latencyMs,
      error: err instanceof Error ? err.message : "Connection failed",
    };
  }
}
