import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  LiveStreamClient,
  getEventSearchJson,
  getEventSearchTextLower,
  matchesStreamLevel,
  shouldReconnectForFilters,
  type StreamFilterOptions,
  type StreamStats,
  type StreamConnectionStatus,
} from "@/lib/api/streaming";
import { compileSafeRegex, testRegexSafely } from "@/lib/api/safe-regex";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { Input } from "@/components/ui/input";
import { FieldMessage, FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { LiveStatus } from "@/components/ui/live-status";
import { cn } from "@/lib/cn";
import {
  Play,
  Pause,
  Trash2,
  Activity,
  Search,
  ArrowDown,
  Highlighter,
  Zap,
  RotateCw,
  AlertTriangle,
  WifiOff,
  X,
} from "lucide-react";
import type { LozaEvent } from "@/types/event";
import { getServiceName } from "@/lib/events/normalize";

const BACKPRESSURE_ALERT_THROTTLE_MS = 5000;
const ROW_HEIGHT = 28;
const OVERSCAN = 10;
const DEFAULT_VIEWPORT_HEIGHT = 600;

export function LiveTailView() {
  const [client] = useState(() => new LiveStreamClient(1000));
  const [status, setStatus] = useState<StreamConnectionStatus>("disconnected");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [errorBannerDismissed, setErrorBannerDismissed] = useState(false);
  const [stats, setStats] = useState<StreamStats>(client.getStats());
  const [events, setEvents] = useState<LozaEvent[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [droppedAlertMessage, setDroppedAlertMessage] = useState("");
  const lastDroppedAlertAtRef = useRef<number>(0);

  // Filters & Highlights
  const [serviceFilter, setServiceFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [searchRegex, setSearchRegex] = useState("");
  const [highlightKeyword, setHighlightKeyword] = useState("");

  // Inspector Drawer
  const [selectedEvent, setSelectedEvent] = useState<LozaEvent | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const appliedFilters = useRef<StreamFilterOptions | null>(null);
  const pendingFrameRef = useRef<number | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

  const cancelPendingFlush = useCallback(() => {
    if (pendingFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingFrameRef.current);
      pendingFrameRef.current = null;
    }
  }, []);

  // Initialize client lifecycle
  useEffect(() => {
    const unsubStatus = client.onStatus((newStatus, error) => {
      setStatus(newStatus);
      setIsPaused(newStatus === "paused");
      if (newStatus === "connecting" || newStatus === "connected") {
        setConnectionError(null);
        setErrorBannerDismissed(false);
      } else if (error) {
        setConnectionError(error);
        setErrorBannerDismissed(false);
      } else if (newStatus === "disconnected") {
        setConnectionError(null);
      }
    });

    const unsubStats = client.onStats((newStats) => {
      setStats(newStats);
      if (newStats.droppedCount <= 0) {
        lastDroppedAlertAtRef.current = 0;
        setDroppedAlertMessage("");
      } else {
        const now = Date.now();
        if (
          lastDroppedAlertAtRef.current === 0 ||
          now - lastDroppedAlertAtRef.current >= BACKPRESSURE_ALERT_THROTTLE_MS
        ) {
          lastDroppedAlertAtRef.current = now;
          setDroppedAlertMessage(
            `${newStats.droppedCount} dropped (backpressure)`
          );
        }
      }
    });

    const unsubEvents = client.onEvent(() => {
      if (pendingFrameRef.current !== null) return;
      pendingFrameRef.current = window.requestAnimationFrame(() => {
        pendingFrameRef.current = null;
        setEvents(client.getEvents());
      });
    });

    client.connect(false);

    return () => {
      cancelPendingFlush();
      unsubStatus();
      unsubStats();
      unsubEvents();
      client.disconnect();
    };
  }, [client, cancelPendingFlush]);

  // Observe scroll container viewport height for virtualization
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      const nextHeight = el.clientHeight > 0 ? el.clientHeight : DEFAULT_VIEWPORT_HEIGHT;
      setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Update client filters when changed. Server-side filters (service/level)
  // are baked into the stream URL, so only those changes reopen the stream.
  useEffect(() => {
    const filters: StreamFilterOptions = {
      service: serviceFilter || undefined,
      level: levelFilter || undefined,
      searchRegex: searchRegex || undefined,
    };
    client.setFilters(filters);
    if (shouldReconnectForFilters(appliedFilters.current, filters)) {
      client.reconnect();
    }
    appliedFilters.current = filters;
  }, [client, serviceFilter, levelFilter, searchRegex]);

  const togglePlayPause = () => {
    if (isPaused) {
      client.resume();
      setIsPaused(false);
    } else {
      client.pause();
      setIsPaused(true);
    }
  };

  const handleClear = () => {
    cancelPendingFlush();
    client.clearBuffer();
    setEvents([]);
    lastDroppedAlertAtRef.current = 0;
    setDroppedAlertMessage("");
  };

  const handleCapacityChange = (cap: number) => {
    cancelPendingFlush();
    client.setCapacity(cap);
    setEvents(client.getEvents());
  };

  const { displayRegex, searchRegexError } = useMemo(() => {
    if (!searchRegex) {
      return { displayRegex: null, searchRegexError: null };
    }

    const { regex, error } = compileSafeRegex(searchRegex);
    return { displayRegex: regex, searchRegexError: error };
  }, [searchRegex]);

  // Filter events locally for display
  const displayEvents = useMemo(() => {
    return events.filter((evt) => {
      if (serviceFilter && getServiceName(evt.service) !== serviceFilter) return false;
      if (!matchesStreamLevel(levelFilter, evt.level ?? "")) return false;
      if (displayRegex && !testRegexSafely(displayRegex, getEventSearchJson(evt))) return false;
      return true;
    });
  }, [events, serviceFilter, levelFilter, displayRegex]);

  const transport = client.getTransport();

  const normalizedHighlightKeyword = useMemo(
    () => highlightKeyword.toLowerCase(),
    [highlightKeyword]
  );

  // Auto-scroll to bottom when new events arrive
  useEffect(() => {
    if (autoScroll && listRef.current && !isPaused) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [displayEvents.length, autoScroll, isPaused]);

  const effectiveViewportHeight = viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT_HEIGHT;
  const totalHeight = displayEvents.length * ROW_HEIGHT;
  const maxScrollTop = Math.max(0, totalHeight - effectiveViewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(effectiveViewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
  const endIndex = Math.min(displayEvents.length, startIndex + visibleCount);
  const visibleEvents = displayEvents.slice(startIndex, endIndex);
  const offsetY = startIndex * ROW_HEIGHT;

  const handleScroll = useCallback(() => {
    if (listRef.current) {
      setScrollTop(listRef.current.scrollTop);
    }
  }, []);
  const isErrorState =
    status === "error" || (status === "reconnecting" && Boolean(connectionError));
  const showInlineErrorBanner =
    (isErrorState || (status === "disconnected" && Boolean(connectionError))) &&
    displayEvents.length > 0 &&
    !errorBannerDismissed;

  return (
    <div className="flex flex-col h-[calc(100vh-12rem)] min-h-[500px] bg-card border border-border rounded-xl overflow-hidden shadow-sm">
      {/* Stream Controls Top Bar */}
      <div className="p-3 bg-card/80 border-b border-border space-y-3 flex-shrink-0">
        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Status & Speed Gauge */}
          <div className="flex items-center gap-3">
            <LiveStatus as="div" className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2.5 w-2.5 rounded-full ${
                  status === "connected"
                    ? "bg-emerald-400 animate-pulse"
                    : status === "connecting" || status === "reconnecting"
                    ? "bg-amber-400 animate-ping"
                    : status === "paused"
                    ? "bg-amber-400"
                    : "bg-red-400"
                }`}
              />
              <span
                className={`text-xs font-semibold uppercase tracking-wider font-mono ${
                  status === "error" ? "text-red-400" : ""
                }`}
              >
                {status}
              </span>
            </LiveStatus>

            <Badge variant="outline" className="text-xs font-mono text-log-duration border-log-duration/30 gap-1">
              <Zap aria-hidden="true" className="h-3 w-3" />
              {stats.eventsPerSecond} events/sec
            </Badge>

            <Badge variant="secondary" className="text-xs font-mono">
              {stats.bufferSize} / {stats.bufferCapacity} in buffer
            </Badge>

            {stats.droppedCount > 0 && (
              <Badge variant="destructive" className="text-xs font-mono">
                {stats.droppedCount} dropped (backpressure)
              </Badge>
            )}
            <LiveStatus as="span" politeness="assertive" srOnly>
              {droppedAlertMessage}
            </LiveStatus>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2">
            {(status === "disconnected" || status === "error" || status === "reconnecting") && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => client.reconnect()}
                className="h-7 text-xs gap-1.5"
              >
                <RotateCw className="h-3 w-3" />
                Reconnect
              </Button>
            )}

            <ToggleButton
              pressed={isPaused}
              variant={isPaused ? "default" : "outline"}
              size="sm"
              onClick={togglePlayPause}
              className="h-7 text-xs gap-1.5"
            >
              {isPaused ? <Play className="h-3 w-3" aria-hidden="true" /> : <Pause className="h-3 w-3" aria-hidden="true" />}
              {isPaused ? "Resume Stream" : "Pause Stream"}
            </ToggleButton>

            <Button
              variant="outline"
              size="sm"
              onClick={handleClear}
              className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              Clear
            </Button>

            <ToggleButton
              pressed={autoScroll}
              variant="outline"
              size="sm"
              onClick={() => setAutoScroll((p) => !p)}
              className={`h-7 text-xs gap-1 ${
                autoScroll ? "bg-primary/10 text-primary border-primary/30" : "text-muted-foreground"
              }`}
            >
              <ArrowDown className="h-3 w-3" aria-hidden="true" />
              Auto-Scroll
            </ToggleButton>

            {/* Buffer Size Selector */}
            <FormField label="Buffer capacity" srOnly>
              {({ id }) => (
                <Select
                  id={id}
                  value={stats.bufferCapacity}
                  onChange={(e) => handleCapacityChange(Number(e.target.value))}
                  className="h-7 rounded bg-background border border-input px-2 text-xs font-mono"
                >
                  <option value="500">500 max</option>
                  <option value="1000">1,000 max</option>
                  <option value="2000">2,000 max</option>
                  <option value="5000">5,000 max</option>
                </Select>
              )}
            </FormField>
          </div>
        </div>

        {/* Live Filters & Highlights Row */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
          <FormField label="Regex search filter" srOnly className="relative">
            {({ id }) => (
              <>
                <Search className="absolute left-2 top-2 h-3 w-3 text-muted-foreground" aria-hidden="true" />
                <Input
                  id={id}
                  value={searchRegex}
                  onChange={(e) => setSearchRegex(e.target.value)}
                  placeholder="Regex search filter..."
                  aria-invalid={searchRegexError ? "true" : undefined}
                  aria-describedby={searchRegexError ? "live-tail-regex-error" : undefined}
                  className={`h-7 text-xs pl-7 font-mono ${searchRegexError ? "border-destructive" : ""}`}
                />
              </>
            )}
          </FormField>

          <FormField label="Highlight keyword" srOnly className="relative">
            {({ id }) => (
              <>
                <Highlighter className="absolute left-2 top-2 h-3 w-3 text-warning" aria-hidden="true" />
                <Input
                  id={id}
                  value={highlightKeyword}
                  onChange={(e) => setHighlightKeyword(e.target.value)}
                  placeholder="Highlight keyword (e.g. panic, 500)..."
                  className="h-7 text-xs pl-7 font-mono"
                />
              </>
            )}
          </FormField>

          <FormField label="Filter by service" srOnly>
            <Input
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              placeholder="Filter by service..."
              className="h-7 text-xs font-mono"
            />
          </FormField>

          <FormField label="Filter by level" srOnly>
            {({ id }) => (
              <Select
                id={id}
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value)}
                className="h-7 w-full rounded bg-background border border-input px-2 text-xs font-mono"
              >
                <option value="">All Levels</option>
                <option value="error-fatal">Error & Fatal</option>
                <option value="warn">Warn</option>
                <option value="info">Info</option>
                <option value="debug">Debug</option>
              </Select>
            )}
          </FormField>
        </div>
        {searchRegexError && (
          <FieldMessage id="live-tail-regex-error">
            {searchRegexError}
          </FieldMessage>
        )}
      </div>

      {/* Dismissible Inline Error Banner when buffered events are visible */}
      {showInlineErrorBanner && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-red-950/30 border-b border-red-900/50 text-xs flex-shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 text-red-400 flex-shrink-0" />
            <span className="text-red-200 font-medium truncate">
              {connectionError || "Unable to connect to Collector stream."}
            </span>
            <span className="hidden sm:inline-block text-[11px] font-mono text-muted-foreground truncate">
              ({transport.label})
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => client.reconnect()}
              className="h-6 px-2.5 text-xs gap-1"
            >
              <RotateCw className="h-3 w-3" />
              Reconnect
            </Button>
            <Link
              to="/settings"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-6 px-2.5 text-xs")}
            >
              Check Settings
            </Link>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dismiss error"
              onClick={() => setErrorBannerDismissed(true)}
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Real-time Streaming Event Log Stream Table */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto font-mono text-[11px] p-2 bg-log-surface"
      >
        {displayEvents.length === 0 ? (
          isErrorState ? (
            <div className="flex items-center justify-center h-full p-6">
              <div
                role="alert"
                className="w-full max-w-md bg-red-950/20 border border-red-900/50 rounded-xl p-6 text-center shadow-lg font-sans"
              >
                <div className="w-10 h-10 rounded-full bg-red-500/10 border border-red-500/25 flex items-center justify-center mx-auto mb-3.5 text-red-500">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-foreground mb-1.5">
                  Live tail connection failed
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed mb-4">
                  {connectionError ||
                    "Unable to connect to Collector stream. Verify the Collector is running or review your endpoint settings."}
                </p>
                <div className="font-mono text-[11px] text-foreground/80 bg-muted/60 border border-red-900/30 rounded-md px-3 py-1.5 mb-5 inline-block max-w-full break-all">
                  Endpoint: {transport.label}
                </div>
                <div className="flex items-center justify-center gap-2.5">
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => client.reconnect()}
                    className="gap-1.5"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Reconnect
                  </Button>
                  <Link
                    to="/settings"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Check Settings
                  </Link>
                </div>
              </div>
            </div>
          ) : status === "disconnected" ? (
            <div className="flex items-center justify-center h-full p-6">
              <div
                role={connectionError ? "alert" : undefined}
                className="w-full max-w-md bg-card/60 border border-border rounded-xl p-6 text-center font-sans"
              >
                <div className="w-10 h-10 rounded-full bg-muted/60 border border-border flex items-center justify-center mx-auto mb-3.5 text-muted-foreground">
                  <WifiOff className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-foreground mb-1.5">
                  Live tail disconnected
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed mb-4">
                  {connectionError || "The live tail stream is currently disconnected."}
                </p>
                <div className="font-mono text-[11px] text-muted-foreground bg-muted/60 border border-border rounded-md px-3 py-1.5 mb-5 inline-block max-w-full break-all">
                  Endpoint: {transport.label}
                </div>
                <div className="flex items-center justify-center gap-2.5">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => client.reconnect()}
                    className="gap-1.5"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Reconnect
                  </Button>
                  <Link
                    to="/settings"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Check Settings
                  </Link>
                </div>
              </div>
            </div>
          ) : status === "connecting" || status === "reconnecting" ? (
            <div className="flex flex-col items-center justify-center h-full text-center space-y-2 text-muted-foreground py-20">
              <Activity className="h-8 w-8 animate-pulse text-amber-400/70" />
              <p className="text-xs">Connecting to Collector stream...</p>
              <span className="text-[10px] text-muted-foreground font-mono">
                Endpoint: {transport.label}
              </span>
            </div>
          ) : events.length > 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center space-y-2 text-muted-foreground py-20">
              <Search className="h-7 w-7 text-muted-foreground/50" />
              <p className="text-xs">No buffered events match the active filters.</p>
              <span className="text-[10px] text-muted-foreground font-mono">
                Endpoint: {transport.label}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-center space-y-2 text-muted-foreground py-20">
              <Activity className="h-8 w-8 animate-pulse text-muted-foreground/50" />
              <p className="text-xs">Waiting for live wide events to stream...</p>
              <span className="text-[10px] text-muted-foreground font-mono">
                Endpoint: {transport.label}
              </span>
            </div>
          )
        ) : (
          <div style={{ height: totalHeight, position: "relative" }}>
            <div style={{ transform: `translateY(${offsetY}px)` }}>
              {visibleEvents.map((evt, offset) => {
                const rowIndex = startIndex + offset;
                const time = evt.timestamp ? evt.timestamp.substring(11, 19) : "--:--:--";
                const level = String(evt.level || "info").toLowerCase();
                const service = getServiceName(evt.service, "sys");
                const eventName = String(evt.event || evt.message || JSON.stringify(evt.attrs || {}));
                const dur = typeof evt.duration_ms === "number" ? evt.duration_ms : undefined;

                const isHighlighted =
                  normalizedHighlightKeyword.length > 0 &&
                  getEventSearchTextLower(evt).includes(normalizedHighlightKeyword);

                return (
                  <button
                    key={evt.event_id || rowIndex}
                    type="button"
                    style={{ height: ROW_HEIGHT - 2, marginBottom: 2 }}
                    onClick={() => {
                      setSelectedEvent(evt);
                      setDrawerOpen(true);
                    }}
                    className={`w-full text-left flex items-center gap-2 px-2 rounded cursor-pointer transition-colors hover:bg-log-row-hover overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isHighlighted
                        ? "bg-log-highlight-bg text-log-highlight border-l-2 border-warning"
                        : level === "error" || level === "fatal"
                        ? "bg-log-error-bg text-log-error"
                        : level === "warn"
                        ? "bg-log-warn-bg text-log-warn"
                        : "text-foreground/90"
                    }`}
                  >
                    <span className="text-muted-foreground text-[10px] select-none flex-shrink-0 w-16">
                      {time}
                    </span>

                    <Badge
                      variant="outline"
                      className={`text-[9px] uppercase px-1 py-0 flex-shrink-0 ${
                        level === "error" || level === "fatal"
                          ? "text-log-error border-log-error/30 bg-log-error-bg"
                          : level === "warn"
                          ? "text-log-warn border-log-warn/30 bg-log-warn-bg"
                          : "text-log-info border-log-info/30 bg-log-info-bg"
                      }`}
                    >
                      {level}
                    </Badge>

                    <span className="text-log-service font-semibold truncate flex-shrink-0 w-28">
                      {service}
                    </span>

                    <span className="truncate flex-1 font-mono text-[11px]">{eventName}</span>

                    {evt.status_code && (
                      <Badge variant="outline" className="text-[9px] font-mono flex-shrink-0">
                        HTTP {evt.status_code}
                      </Badge>
                    )}

                    {dur !== undefined && (
                      <Badge variant="outline" className="text-[9px] font-mono text-log-duration flex-shrink-0">
                        {dur.toFixed(0)}ms
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Freeze & Inspect Drawer */}
      <EventDetailDrawer
        event={selectedEvent}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
      />
    </div>
  );
}
