import {
  getCollectorUrl,
  getWebSocketUrl,
  getApiKey,
  getActiveEnvironment,
  getActiveCollector,
  resolveCollectorEnvironment,
  fetchJSON,
} from "./client";
import { EndpointValidationError, validateEndpointUrl } from "./endpoint-policy";
import { useAppStore } from "@/stores/app.store";
import type { LozaEvent } from "@/types/event";
import { getServiceName, normalizeLozaEvent } from "@/lib/events/normalize";
import { compileSafeRegex, testRegexSafely } from "./safe-regex";

export type StreamConnectionStatus =
  | "connecting"
  | "connected"
  | "paused"
  | "reconnecting"
  | "disconnected"
  | "error";

export type StreamTransport = "ndjson" | "websocket";

export interface StreamTransportInfo {
  transport: StreamTransport;
  endpoint: string;
  label: string;
}

/** A combined error/fatal selection is filtered locally because the collector
 * accepts a single level in its URL, not a severity group. */
export function matchesStreamLevel(filter: string | undefined, level: string): boolean {
  if (!filter) return true;
  if (filter === "error-fatal") return level === "error" || level === "fatal";
  return level === filter;
}

export interface StreamFilterOptions {
  service?: string;
  kind?: string;
  level?: string;
  trace_id?: string;
  incident_id?: string;
  searchRegex?: string;
}

/**
 * Server-side filters (service/level) are baked into the stream URL, so only
 * changes to those require reopening the connection. `searchRegex` is applied
 * client-side and never sent to the server. `null` means the initial mount,
 * where the lifecycle effect has already opened the stream.
 */
export function shouldReconnectForFilters(
  previous: StreamFilterOptions | null,
  next: StreamFilterOptions
): boolean {
  if (previous === null) return false;
  return previous.service !== next.service || previous.level !== next.level;
}

export interface StreamStats {
  eventsReceived: number;
  eventsPerSecond: number;
  bytesReceived: number;
  bufferSize: number;
  bufferCapacity: number;
  droppedCount: number;
  connectedSince?: Date;
}

export type StreamEventCallback = (event: LozaEvent) => void;
export type StreamEventBatchCallback = (events: LozaEvent[]) => void;
export type StreamStatusCallback = (status: StreamConnectionStatus, error?: string) => void;
export type StreamStatsCallback = (stats: StreamStats) => void;

interface CachedEventSearchText {
  raw: string;
  lower?: string;
}

const eventSearchTextCache = new WeakMap<LozaEvent, CachedEventSearchText>();

export function cacheEventSearchText(event: LozaEvent, rawJson: string): void {
  eventSearchTextCache.set(event, { raw: rawJson });
}

export function getEventSearchText(event: LozaEvent): string {
  const cached = eventSearchTextCache.get(event);
  if (cached) return cached.raw;
  const raw = JSON.stringify(event);
  eventSearchTextCache.set(event, { raw });
  return raw;
}

export function getEventLowerSearchText(event: LozaEvent): string {
  let cached = eventSearchTextCache.get(event);
  if (!cached) {
    cached = { raw: JSON.stringify(event) };
    eventSearchTextCache.set(event, cached);
  }
  if (cached.lower === undefined) {
    cached.lower = cached.raw.toLowerCase();
  }
  return cached.lower;
}

const TAIL_WEBSOCKET_PROTOCOL = "loza.tail.v1";
const TAIL_WEBSOCKET_AUTH_PROTOCOL_PREFIX = "loza.auth.v1.";

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Maximum NDJSON line size (1 MiB) buffered before discarding until the next newline. */
export const MAX_NDJSON_LINE_BYTES = 1024 * 1024;

/**
 * Returns the cached JSON serialization of a LozaEvent for search/regex matching.
 * Alias for `getEventSearchText` backed by the same WeakMap cache.
 */
export const getEventSearchJson = getEventSearchText;

/**
 * Returns the cached lowercase JSON serialization of a LozaEvent for case-insensitive highlighting.
 * Alias for `getEventLowerSearchText` backed by the same WeakMap cache.
 */
export const getEventSearchTextLower = getEventLowerSearchText;

/**
 * Builds the WebSocket subprotocol list for live tailing. Long-lived API keys
 * must never be passed here; only a short-lived, single-use ticket minted by
 * POST /ws/ticket (or /collectors/{collector}/ws/ticket) may be attached under
 * `loza.auth.v1.`.
 */
export function buildWebSocketProtocols(ticket?: string): string[] {
  const trimmed = ticket?.trim();
  if (!trimmed) {
    return [TAIL_WEBSOCKET_PROTOCOL];
  }
  return [
    TAIL_WEBSOCKET_PROTOCOL,
    `${TAIL_WEBSOCKET_AUTH_PROTOCOL_PREFIX}${encodeBase64Url(trimmed)}`,
  ];
}

export function buildTailNdjsonUrl(
  configuredUrl: string,
  collector: string,
  filters: StreamFilterOptions
): string {
  const url = validateEndpointUrl(configuredUrl, {
    purpose: "http",
    requireTls: Boolean(getApiKey()),
  });

  let prefix = url.pathname.replace(/\/+$/, "");
  for (const suffix of ["/ws/tail", "/tail"]) {
    if (prefix.endsWith(suffix)) {
      prefix = prefix.slice(0, -suffix.length);
      break;
    }
  }

  const tailPath = collector
    ? `/collectors/${encodeURIComponent(collector)}/tail`
    : "/tail";
  url.pathname = `${prefix}${tailPath}`.replace(/\/{2,}/g, "/");

  for (const name of ["service", "kind", "level", "trace_id", "incident_id"]) {
    url.searchParams.delete(name);
  }
  if (filters.service) url.searchParams.set("service", filters.service);
  if (filters.kind) url.searchParams.set("kind", filters.kind);
  if (filters.level && filters.level !== "error-fatal") url.searchParams.set("level", filters.level);
  if (filters.trace_id) url.searchParams.set("trace_id", filters.trace_id);
  if (filters.incident_id) url.searchParams.set("incident_id", filters.incident_id);

  return url.toString();
}

export function buildTailWebSocketUrl(
  configuredUrl: string,
  collector: string,
  environment: string,
  filters: StreamFilterOptions
): string {
  const url = validateEndpointUrl(configuredUrl, {
    purpose: "websocket",
    requireTls: Boolean(getApiKey()),
  });
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error("WebSocket URL must use ws, wss, http, or https");
  }

  let prefix = url.pathname.replace(/\/+$/, "");
  for (const suffix of ["/ws/tail", "/tail", "/ws"]) {
    if (prefix.endsWith(suffix)) {
      prefix = prefix.slice(0, -suffix.length);
      break;
    }
  }
  const tailPath = collector
    ? `/collectors/${encodeURIComponent(collector)}/ws/tail`
    : "/ws/tail";
  url.pathname = `${prefix}${tailPath}`.replace(/\/{2,}/g, "/");

  for (const name of ["service", "kind", "level", "trace_id", "incident_id", "environment"]) {
    url.searchParams.delete(name);
  }
  for (const [name, value] of Object.entries(filters)) {
    if (name !== "searchRegex" && !(name === "level" && value === "error-fatal") && value) url.searchParams.set(name, value);
  }
  if (collector) {
    url.searchParams.set("environment", resolveCollectorEnvironment(environment));
  } else if (environment && environment !== "all") {
    url.searchParams.set("environment", environment);
  }
  return url.toString();
}

export class RingBuffer<T> {
  private buffer: (T | undefined)[];
  private capacity: number;
  private head = 0;
  private tail = 0;
  private size = 0;

  constructor(capacity = 1000) {
    this.capacity = Math.max(1, capacity);
    this.buffer = new Array(this.capacity);
  }

  push(item: T): boolean {
    let dropped = false;
    if (this.size === this.capacity) {
      // Overwrite oldest item at head
      this.head = (this.head + 1) % this.capacity;
      dropped = true;
    } else {
      this.size++;
    }

    this.buffer[this.tail] = item;
    this.tail = (this.tail + 1) % this.capacity;
    return dropped;
  }

  toArray(): T[] {
    const result: T[] = [];
    let idx = this.head;
    for (let i = 0; i < this.size; i++) {
      const item = this.buffer[idx];
      if (item !== undefined) {
        result.push(item);
      }
      idx = (idx + 1) % this.capacity;
    }
    return result;
  }

  clear(): void {
    this.buffer = new Array(this.capacity);
    this.head = 0;
    this.tail = 0;
    this.size = 0;
  }

  setCapacity(newCapacity: number): void {
    const items = this.toArray();
    this.capacity = Math.max(1, newCapacity);
    this.buffer = new Array(this.capacity);
    this.head = 0;
    this.tail = 0;
    this.size = 0;
    for (const item of items.slice(-this.capacity)) {
      this.push(item);
    }
  }

  getSize(): number {
    return this.size;
  }

  getCapacity(): number {
    return this.capacity;
  }
}

export class LiveStreamClient {
  private status: StreamConnectionStatus = "disconnected";
  private ringBuffer: RingBuffer<LozaEvent>;
  private abortController: AbortController | null = null;
  private ws: WebSocket | null = null;
  private filters: StreamFilterOptions = {};
  private searchRegex: RegExp | null = null;
  private paused = false;

  private stats: StreamStats = {
    eventsReceived: 0,
    eventsPerSecond: 0,
    bytesReceived: 0,
    bufferSize: 0,
    bufferCapacity: 1000,
    droppedCount: 0,
  };

  private secondWindowEvents = 0;
  private speedIntervalTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private useWebSocket = false;

  private readonly textEncoder = new TextEncoder();
  private eventListeners = new Set<StreamEventCallback>();
  private batchListeners = new Set<StreamEventBatchCallback>();
  private statusListeners = new Set<StreamStatusCallback>();
  private statsListeners = new Set<StreamStatsCallback>();
  private pendingBatch: LozaEvent[] = [];
  private pendingFlushFrameId: number | null = null;
  private pendingFlushMicrotask = false;
  private flushGeneration = 0;

  constructor(bufferCapacity = 1000) {
    this.ringBuffer = new RingBuffer<LozaEvent>(bufferCapacity);
  }

  public getStatus(): StreamConnectionStatus {
    return this.status;
  }

  public getTransport(): StreamTransportInfo {
    const collector = getActiveCollector();
    if (this.useWebSocket) {
      const endpoint = collector
        ? `/collectors/${encodeURIComponent(collector)}/ws/tail`
        : "/ws/tail";
      return {
        transport: "websocket",
        endpoint,
        label: `${endpoint} (WebSocket)`,
      };
    }
    const endpoint = collector
      ? `/collectors/${encodeURIComponent(collector)}/tail`
      : "/tail";
    return {
      transport: "ndjson",
      endpoint,
      label: `${endpoint} (NDJSON)`,
    };
  }

  public getEvents(): LozaEvent[] {
    return this.ringBuffer.toArray();
  }

  public getStats(): StreamStats {
    return {
      ...this.stats,
      bufferSize: this.ringBuffer.getSize(),
      bufferCapacity: this.ringBuffer.getCapacity(),
    };
  }

  public setCapacity(capacity: number): void {
    this.ringBuffer.setCapacity(capacity);
    this.emitStats();
  }

  public setFilters(filters: StreamFilterOptions): string | null {
    this.filters = { ...filters };
    const { regex, error } = compileSafeRegex(filters.searchRegex ?? "");
    this.searchRegex = regex;
    return error;
  }

  public onEvent(cb: StreamEventCallback): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  public onEventBatch(cb: StreamEventBatchCallback): () => void {
    this.batchListeners.add(cb);
    return () => this.batchListeners.delete(cb);
  }

  public onStatus(cb: StreamStatusCallback): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  public onStats(cb: StreamStatsCallback): () => void {
    this.statsListeners.add(cb);
    return () => this.statsListeners.delete(cb);
  }

  private setStatus(status: StreamConnectionStatus, error?: string): void {
    this.status = status;
    this.statusListeners.forEach((cb) => cb(status, error));
  }

  private emitStats(): void {
    const currentStats = this.getStats();
    this.statsListeners.forEach((cb) => cb(currentStats));
  }

  public startSpeedMeter(): void {
    if (this.speedIntervalTimer !== null) return;
    this.speedIntervalTimer = window.setInterval(() => {
      this.stats.eventsPerSecond = this.secondWindowEvents;
      this.secondWindowEvents = 0;
      if (typeof document !== "undefined" && document.hidden) return;
      this.emitStats();
    }, 1000);
  }

  public stopSpeedMeter(): void {
    if (this.speedIntervalTimer !== null) {
      window.clearInterval(this.speedIntervalTimer);
      this.speedIntervalTimer = null;
    }
  }

  public pause(): void {
    if (this.status === "connected") {
      this.paused = true;
      this.setStatus("paused");
    }
  }

  public resume(): void {
    if (this.status === "paused") {
      this.paused = false;
      this.setStatus("connected");
    }
  }

  public clearBuffer(): void {
    this.cancelPendingFlush();
    this.ringBuffer.clear();
    this.emitStats();
  }

  public connect(useWebSocket = false): void {
    // An explicit (re)connect is a fresh start: clear any exhausted backoff so
    // manual retry and filter changes work again after repeated failures.
    this.reconnectAttempts = 0;
    this.establishConnection(useWebSocket);
  }

  /** Re-establish the stream using the currently selected transport. */
  public reconnect(): void {
    this.connect(this.useWebSocket);
  }

  private establishConnection(useWebSocket: boolean): void {
    this.disconnect();
    this.useWebSocket = useWebSocket;
    this.paused = false;
    this.startSpeedMeter();

    if (useWebSocket) {
      this.connectWebSocket();
    } else {
      this.connectNdjson();
    }
  }

  private connectNdjson(): void {
    this.setStatus("connecting");
    const controller = new AbortController();
    this.abortController = controller;

    const collector = getActiveCollector();
    const env = getActiveEnvironment();
    const key = getApiKey();

    let configuredUrl: string;
    try {
      configuredUrl = useAppStore.getState().collectorUrl?.trim() || getCollectorUrl();
    } catch {
      configuredUrl = getCollectorUrl();
    }

    let url: string;
    try {
      url = buildTailNdjsonUrl(configuredUrl, collector, this.filters);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Invalid collector endpoint URL";
      this.setStatus("error", msg);
      return;
    }

    const headers: Record<string, string> = {
      Accept: "application/x-ndjson, text/event-stream, */*",
    };
    if (key) headers["Authorization"] = `Bearer ${key}`;
    if (collector) {
      headers["X-Loza-Env"] = resolveCollectorEnvironment(env);
    } else if (env && env !== "all") {
      headers["X-Loza-Env"] = env;
    }

    fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    })
      .then(async (response) => {
        if (this.abortController !== controller) return;
        if (!response.ok) {
          const statusDetail = response.statusText ? `: ${response.statusText}` : "";
          const err = new Error(`HTTP ${response.status}${statusDetail}`) as Error & {
            status?: number;
          };
          err.status = response.status;
          throw err;
        }
        if (!response.body) {
          throw new Error("No response body available for streaming");
        }

        this.reconnectAttempts = 0;
        this.stats.connectedSince = new Date();
        this.setStatus("connected");

        const reader = response.body.getReader();
        let decoder = new TextDecoder();
        let partialChunk = "";
        let partialChunkBytes = 0;
        let droppingOversizedLine = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          if (value) {
            this.stats.bytesReceived += value.byteLength;
            let lineStart = 0;

            for (let i = 0; i < value.byteLength; i++) {
              if (value[i] === 0x0a) {
                const segment = value.subarray(lineStart, i);
                if (droppingOversizedLine) {
                  droppingOversizedLine = false;
                  partialChunk = "";
                  partialChunkBytes = 0;
                } else if (partialChunkBytes + segment.byteLength > MAX_NDJSON_LINE_BYTES) {
                  this.stats.droppedCount++;
                  partialChunk = "";
                  partialChunkBytes = 0;
                  decoder = new TextDecoder();
                } else {
                  const line = partialChunk + decoder.decode(segment, { stream: false });
                  partialChunk = "";
                  partialChunkBytes = 0;
                  const trimmed = line.trim();
                  if (trimmed) {
                    this.processRawLine(trimmed);
                  }
                }
                lineStart = i + 1;
              }
            }

            if (lineStart < value.byteLength) {
              const remainder = value.subarray(lineStart);
              if (!droppingOversizedLine) {
                if (partialChunkBytes + remainder.byteLength > MAX_NDJSON_LINE_BYTES) {
                  this.stats.droppedCount++;
                  partialChunk = "";
                  partialChunkBytes = 0;
                  droppingOversizedLine = true;
                  decoder = new TextDecoder();
                } else {
                  partialChunk += decoder.decode(remainder, { stream: true });
                  partialChunkBytes += remainder.byteLength;
                }
              }
            }
          }
        }

        // The final line may not end with a newline. The loop above only
        // processes complete lines and keeps the remainder in partialChunk, so
        // flush it here or the last event is lost when the stream ends.
        if (!droppingOversizedLine) {
          partialChunk += decoder.decode();
          const trailingLine = partialChunk.trim();
          if (trailingLine) {
            this.processRawLine(trailingLine);
          }
        }

        if (this.abortController === controller && !controller.signal.aborted) {
          this.scheduleReconnect();
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || this.abortController !== controller) {
          return;
        }
        const msg = err instanceof Error ? err.message : "Stream connection error";
        const httpStatus =
          err instanceof Error && "status" in err
            ? (err as { status?: number }).status
            : undefined;
        this.setStatus("error", msg);
        if (httpStatus !== 401 && httpStatus !== 403) {
          this.scheduleReconnect(true);
        }
      });
  }

  private connectWebSocket(): void {
    this.setStatus("connecting");
    const collector = getActiveCollector();
    const environment = getActiveEnvironment();
    const credential = getApiKey();
    let configuredUrl: string;
    try {
      configuredUrl = useAppStore.getState().wsUrl?.trim() || getWebSocketUrl();
    } catch {
      configuredUrl = getWebSocketUrl();
    }

    try {
      const url = buildTailWebSocketUrl(
        configuredUrl,
        collector,
        environment,
        this.filters
      );

      // Authenticated WebSocket tails exchange the bearer API key for a
      // short-lived, single-use ticket over HTTP(S) and send only that ticket
      // in Sec-WebSocket-Protocol. Transport TLS enforcement (wss:// on
      // non-loopback hosts, ws:// allowed on loopback) is handled above by
      // validateEndpointUrl.
      const openSocket = (ticket?: string) => {
        const socket = new WebSocket(url, buildWebSocketProtocols(ticket));
        this.ws = socket;
        socket.onopen = () => {
          if (this.ws !== socket) return;
          this.reconnectAttempts = 0;
          this.stats.connectedSince = new Date();
          this.setStatus("connected");
        };

        socket.onmessage = (event) => {
          if (this.ws !== socket) return;
          if (typeof event.data === "string") {
            this.stats.bytesReceived += this.textEncoder.encode(event.data).byteLength;
            this.processRawLine(event.data);
          }
        };

        socket.onerror = () => {
          if (this.ws !== socket) return;
          this.setStatus("error", "WebSocket connection error");
        };

        socket.onclose = () => {
          if (this.ws !== socket) return;
          this.ws = null;
          if (this.status !== "disconnected") {
            this.scheduleReconnect();
          }
        };
      };

      if (!credential) {
        openSocket();
        return;
      }

      const controller = new AbortController();
      this.abortController = controller;
      const ticketPath = collector
        ? `/collectors/${encodeURIComponent(collector)}/ws/ticket`
        : "/ws/ticket";

      fetchJSON<{ ticket?: string }>(ticketPath, {
        method: "POST",
        signal: controller.signal,
      })
        .then((res) => {
          if (this.abortController !== controller || controller.signal.aborted) {
            return;
          }
          const ticket = res?.ticket?.trim();
          if (!ticket) {
            throw new Error("Collector returned an empty WebSocket ticket");
          }
          openSocket(ticket);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || this.abortController !== controller) {
            return;
          }
          const msg = err instanceof Error ? err.message : "Failed to obtain WebSocket ticket";
          this.setStatus("error", msg);
          this.scheduleReconnect();
        });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "WebSocket initialization error";
      this.setStatus("error", msg);
      if (!(err instanceof EndpointValidationError)) {
        this.scheduleReconnect();
      }
    }
  }

  private processRawLine(line: string): void {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return;
      }
      const event = normalizeLozaEvent(parsed);
      if (!event.event_id || !event.timestamp) {
        return;
      }

      if (this.filters.service && getServiceName(event.service) !== this.filters.service) return;
      if (this.filters.kind && event.kind !== this.filters.kind) return;
      if (!matchesStreamLevel(this.filters.level, event.level ?? "")) return;
      if (this.filters.trace_id && event.trace_id !== this.filters.trace_id) return;
      if (this.filters.incident_id && event.incident_id !== this.filters.incident_id) return;
      if (this.searchRegex && !testRegexSafely(this.searchRegex, line)) return;

      cacheEventSearchText(event, line);

      this.stats.eventsReceived++;
      this.secondWindowEvents++;

      if (!this.paused) {
        const wasDropped = this.ringBuffer.push(event);
        if (wasDropped) {
          this.stats.droppedCount++;
        }
        if (this.batchListeners.size > 0 || this.eventListeners.size > 0) {
          this.pendingBatch.push(event);
          this.scheduleBatchFlush();
        }
      }
    } catch {
      // Ignored malformed stream line
    }
  }

  private scheduleBatchFlush(): void {
    if (this.pendingFlushFrameId !== null || this.pendingFlushMicrotask) return;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      this.pendingFlushFrameId = window.requestAnimationFrame(() => {
        this.pendingFlushFrameId = null;
        this.flushPendingEvents();
      });
    } else {
      const generation = this.flushGeneration;
      this.pendingFlushMicrotask = true;
      queueMicrotask(() => {
        if (!this.pendingFlushMicrotask || this.flushGeneration !== generation) return;
        this.pendingFlushMicrotask = false;
        this.flushPendingEvents();
      });
    }
  }

  private cancelPendingFlush(): void {
    this.flushGeneration++;
    this.pendingBatch = [];
    this.pendingFlushMicrotask = false;
    if (this.pendingFlushFrameId !== null) {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this.pendingFlushFrameId);
      }
      this.pendingFlushFrameId = null;
    }
  }

  private flushPendingEvents(): void {
    if (this.pendingBatch.length === 0) return;
    const batch = this.pendingBatch;
    this.pendingBatch = [];
    this.batchListeners.forEach((cb) => cb(batch));
    if (this.eventListeners.size > 0) {
      for (const event of batch) {
        this.eventListeners.forEach((cb) => cb(event));
      }
    }
  }

  private scheduleReconnect(preserveErrorStatus = false): void {
    if (this.reconnectTimer !== null) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.setStatus("disconnected", "Max reconnect attempts reached");
      return;
    }

    this.reconnectAttempts++;
    if (!preserveErrorStatus) {
      this.setStatus("reconnecting");
    }

    const backoffMs = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 15000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      // Automatic retries must keep the backoff counter; only an explicit
      // connect()/reconnect() resets it.
      this.establishConnection(this.useWebSocket);
    }, backoffMs);
  }

  public disconnect(): void {
    this.cancelPendingFlush();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.close();
    }
    this.stopSpeedMeter();
    this.setStatus("disconnected");
  }
}
