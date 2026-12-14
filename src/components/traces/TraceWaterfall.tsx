import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { ToggleButton } from "@/components/ui/toggle-button";
import {
  ChevronRight,
  ChevronDown,
  Clock,
  GitBranch,
  AlertTriangle,
  Flame,
  Search,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
} from "lucide-react";
import type { TraceTree, TraceSpan } from "@/lib/traces/trace-builder";

const ROW_HEIGHT = 40; // Matches h-10 (2.5rem = 40px)
const DEFAULT_VIEWPORT_HEIGHT = 600;
const OVERSCAN = 10;

interface TraceWaterfallProps {
  traceTree: TraceTree;
  selectedSpanId?: string;
  onSelectSpan: (span: TraceSpan) => void;
}

export interface SpanFilterCriteria {
  query: string;
  errorsOnly: boolean;
  selectedServices: ReadonlySet<string>;
}

export function isSpanError(span: TraceSpan): boolean {
  return (
    span.level === "error" ||
    span.level === "fatal" ||
    Boolean(span.error_type) ||
    Boolean(span.error_message) ||
    (span.status_code !== undefined && span.status_code >= 400)
  );
}

export function spanMatchesFilter(
  span: TraceSpan,
  criteria: SpanFilterCriteria
): boolean {
  if (criteria.errorsOnly && !isSpanError(span)) {
    return false;
  }

  if (
    criteria.selectedServices.size > 0 &&
    !criteria.selectedServices.has(span.service)
  ) {
    return false;
  }

  const needle = criteria.query.trim().toLowerCase();
  if (!needle) {
    return true;
  }

  if (
    span.name.toLowerCase().includes(needle) ||
    span.service.toLowerCase().includes(needle) ||
    (span.route && span.route.toLowerCase().includes(needle)) ||
    (span.method && span.method.toLowerCase().includes(needle)) ||
    (span.error_type && span.error_type.toLowerCase().includes(needle)) ||
    (span.error_message && span.error_message.toLowerCase().includes(needle))
  ) {
    return true;
  }

  if (span.attrs) {
    for (const [key, value] of Object.entries(span.attrs)) {
      if (key.toLowerCase().includes(needle)) return true;
      if (value !== undefined && value !== null) {
        const serialized =
          typeof value === "object" ? JSON.stringify(value) : String(value);
        if (serialized.toLowerCase().includes(needle)) return true;
      }
    }
  }

  return false;
}

export function computeVisibleSpanIds(
  rootSpans: TraceSpan[],
  matchedIds: ReadonlySet<string>
): Set<string> {
  const visible = new Set<string>();
  const visited = new Set<string>();

  function visit(span: TraceSpan): boolean {
    if (visited.has(span.id)) return visible.has(span.id);
    visited.add(span.id);

    let descendantMatched = false;
    for (const child of span.children) {
      if (visit(child)) {
        descendantMatched = true;
      }
    }
    const selfMatched = matchedIds.has(span.id);
    if (selfMatched || descendantMatched) {
      visible.add(span.id);
      return true;
    }
    return false;
  }

  for (const root of rootSpans) {
    visit(root);
  }
  return visible;
}

export interface SpanBarGeometry {
  visible: boolean;
  leftPercent: number;
  widthPercent: number;
  clippedStartMs: number;
  clippedEndMs: number;
}

export function computeSpanBarGeometry(
  startOffsetMs: number,
  durationMs: number,
  windowStartMs: number,
  windowEndMs: number
): SpanBarGeometry {
  const windowDuration = Math.max(0.001, windowEndMs - windowStartMs);
  const spanStart = startOffsetMs;
  const spanEnd = startOffsetMs + Math.max(0, durationMs);

  if (spanEnd < windowStartMs || spanStart > windowEndMs) {
    return {
      visible: false,
      leftPercent: 0,
      widthPercent: 0,
      clippedStartMs: spanStart,
      clippedEndMs: spanEnd,
    };
  }

  const clippedStartMs = Math.max(spanStart, windowStartMs);
  const clippedEndMs = Math.min(spanEnd, windowEndMs);
  const leftPercent = Math.min(
    100,
    Math.max(0, ((clippedStartMs - windowStartMs) / windowDuration) * 100)
  );
  const rawWidth = ((clippedEndMs - clippedStartMs) / windowDuration) * 100;
  const widthPercent = Math.min(100 - leftPercent, Math.max(1, rawWidth));

  return {
    visible: true,
    leftPercent,
    widthPercent,
    clippedStartMs,
    clippedEndMs,
  };
}

function formatAxisTick(ms: number, windowDuration: number): string {
  if (windowDuration < 10) {
    return `${ms.toFixed(1)}ms`;
  }
  return `${Math.round(ms)}ms`;
}

export const TraceWaterfall = memo(function TraceWaterfall({
  traceTree,
  selectedSpanId,
  onSelectSpan,
}: TraceWaterfallProps) {
  const [collapsedSpans, setCollapsedSpans] = useState<Record<string, boolean>>({});
  const [prevTraceId, setPrevTraceId] = useState(traceTree.trace_id);
  const [highlightCriticalPath, setHighlightCriticalPath] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // In-trace span filtering state
  const [spanSearch, setSpanSearch] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [selectedServices, setSelectedServices] = useState<Set<string>>(() => new Set());

  // Timeline zoom state: null represents full [0, totalDuration]
  const [zoomWindow, setZoomWindow] = useState<[number, number] | null>(null);
  const [dragRange, setDragRange] = useState<{ startFrac: number; currentFrac: number } | null>(null);
  const axisRef = useRef<HTMLDivElement | null>(null);

  // Reset collapse, scroll, zoom, and filters when switching to a different trace
  if (prevTraceId !== traceTree.trace_id) {
    setPrevTraceId(traceTree.trace_id);
    setCollapsedSpans({});
    setScrollTop(0);
    setZoomWindow(null);
    setDragRange(null);
    setSpanSearch("");
    setErrorsOnly(false);
    setSelectedServices(new Set());
  }

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [traceTree.trace_id]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      const nextHeight = el.clientHeight > 0 ? el.clientHeight : DEFAULT_VIEWPORT_HEIGHT;
      setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const totalDuration = Math.max(1, traceTree.total_duration_ms);
  const minWindowMs = Math.max(1, totalDuration * 0.01);

  const windowStartMs = zoomWindow
    ? Math.max(0, Math.min(zoomWindow[0], totalDuration - minWindowMs))
    : 0;
  const windowEndMs = zoomWindow
    ? Math.min(totalDuration, Math.max(zoomWindow[1], windowStartMs + minWindowMs))
    : totalDuration;
  const windowDuration = Math.max(0.001, windowEndMs - windowStartMs);
  const isZoomed = zoomWindow !== null && (windowStartMs > 0.01 || windowEndMs < totalDuration - 0.01);

  const handleZoomIn = useCallback(() => {
    const currentWidth = windowEndMs - windowStartMs;
    const nextWidth = Math.max(minWindowMs, currentWidth * 0.5);
    const center = (windowStartMs + windowEndMs) / 2;
    let nextStart = center - nextWidth / 2;
    let nextEnd = center + nextWidth / 2;
    if (nextStart < 0) {
      nextEnd = Math.min(totalDuration, nextEnd - nextStart);
      nextStart = 0;
    }
    if (nextEnd > totalDuration) {
      nextStart = Math.max(0, nextStart - (nextEnd - totalDuration));
      nextEnd = totalDuration;
    }
    setZoomWindow([nextStart, nextEnd]);
  }, [minWindowMs, totalDuration, windowEndMs, windowStartMs]);

  const handleZoomOut = useCallback(() => {
    if (!isZoomed) return;
    const currentWidth = windowEndMs - windowStartMs;
    const nextWidth = Math.min(totalDuration, currentWidth * 2);
    if (nextWidth >= totalDuration * 0.99) {
      setZoomWindow(null);
      return;
    }
    const center = (windowStartMs + windowEndMs) / 2;
    let nextStart = center - nextWidth / 2;
    let nextEnd = center + nextWidth / 2;
    if (nextStart < 0) {
      nextEnd = Math.min(totalDuration, nextEnd - nextStart);
      nextStart = 0;
    }
    if (nextEnd > totalDuration) {
      nextStart = Math.max(0, nextStart - (nextEnd - totalDuration));
      nextEnd = totalDuration;
    }
    setZoomWindow([nextStart, nextEnd]);
  }, [isZoomed, totalDuration, windowEndMs, windowStartMs]);

  const handleResetZoom = useCallback(() => {
    setZoomWindow(null);
  }, []);

  const getAxisFraction = useCallback((clientX: number): number => {
    const rect = axisRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const handleAxisMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const startFrac = getAxisFraction(event.clientX);
    setDragRange({ startFrac, currentFrac: startFrac });
  };

  useEffect(() => {
    if (!dragRange) return;

    const handleMouseMove = (event: MouseEvent) => {
      const currentFrac = getAxisFraction(event.clientX);
      setDragRange((prev) => (prev ? { ...prev, currentFrac } : null));
    };

    const handleMouseUp = (event: MouseEvent) => {
      const endFrac = getAxisFraction(event.clientX);
      setDragRange((prev) => {
        if (!prev) return null;
        const lowFrac = Math.min(prev.startFrac, endFrac);
        const highFrac = Math.max(prev.startFrac, endFrac);
        if (highFrac - lowFrac >= 0.02) {
          const nextStart = windowStartMs + lowFrac * windowDuration;
          const nextEnd = Math.max(
            nextStart + minWindowMs,
            windowStartMs + highFrac * windowDuration
          );
          setZoomWindow([
            Math.max(0, nextStart),
            Math.min(totalDuration, nextEnd),
          ]);
        }
        return null;
      });
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragRange, getAxisFraction, minWindowMs, totalDuration, windowDuration, windowStartMs]);

  const toggleServiceFilter = (service: string) => {
    setSelectedServices((prev) => {
      const next = new Set(prev);
      if (next.has(service)) {
        next.delete(service);
      } else {
        next.add(service);
      }
      return next;
    });
  };

  const hasActiveFilters =
    spanSearch.trim().length > 0 || errorsOnly || selectedServices.size > 0;

  const clearFilters = () => {
    setSpanSearch("");
    setErrorsOnly(false);
    setSelectedServices(new Set());
  };

  const { matchedSpanIds, visibleSpanIds } = useMemo(() => {
    if (!hasActiveFilters) {
      return {
        matchedSpanIds: new Set<string>(),
        visibleSpanIds: null as Set<string> | null,
      };
    }

    const criteria: SpanFilterCriteria = {
      query: spanSearch,
      errorsOnly,
      selectedServices,
    };
    const matched = new Set<string>();
    for (const span of traceTree.all_spans) {
      if (spanMatchesFilter(span, criteria)) {
        matched.add(span.id);
      }
    }
    const visible = computeVisibleSpanIds(traceTree.root_spans, matched);
    return { matchedSpanIds: matched, visibleSpanIds: visible };
  }, [errorsOnly, hasActiveFilters, selectedServices, spanSearch, traceTree.all_spans, traceTree.root_spans]);

  const toggleCollapse = (spanId: string) => {
    setCollapsedSpans((prev) => ({ ...prev, [spanId]: !prev[spanId] }));
  };

  const expandAll = () => setCollapsedSpans({});
  const collapseAll = () => {
    const all: Record<string, boolean> = {};
    for (const s of traceTree.all_spans) {
      if (s.children.length > 0) all[s.id] = true;
    }
    setCollapsedSpans(all);
  };

  const axisTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) =>
    formatAxisTick(windowStartMs + windowDuration * fraction, windowDuration)
  );

  // Iteratively flatten visible spans in pre-order DFS with cycle protection
  const visibleSpans = useMemo(() => {
    const result: TraceSpan[] = [];
    const visited = new Set<string>();
    const stack: TraceSpan[] = [];

    for (let i = traceTree.root_spans.length - 1; i >= 0; i--) {
      stack.push(traceTree.root_spans[i]);
    }

    while (stack.length > 0) {
      const span = stack.pop()!;
      if (visited.has(span.id)) continue;
      visited.add(span.id);

      if (visibleSpanIds && !visibleSpanIds.has(span.id)) {
        continue;
      }

      result.push(span);

      // Auto-expand ancestor context rows while filtering so matched descendants stay visible
      const isRowCollapsed = hasActiveFilters ? false : Boolean(collapsedSpans[span.id]);
      if (!isRowCollapsed && span.children.length > 0) {
        for (let i = span.children.length - 1; i >= 0; i--) {
          stack.push(span.children[i]);
        }
      }
    }

    return result;
  }, [traceTree.root_spans, collapsedSpans, visibleSpanIds, hasActiveFilters]);

  const totalHeight = visibleSpans.length * ROW_HEIGHT;
  const effectiveViewportHeight =
    viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT_HEIGHT;
  const maxScrollTop = Math.max(0, totalHeight - effectiveViewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);

  const startIndex = Math.max(0, Math.floor(clampedScrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(effectiveViewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
  const endIndex = Math.min(visibleSpans.length, startIndex + visibleCount);
  const renderedSpans = visibleSpans.slice(startIndex, endIndex);
  const offsetY = startIndex * ROW_HEIGHT;

  const renderSpanRow = (span: TraceSpan) => {
    const isDirectMatch = !hasActiveFilters || matchedSpanIds.has(span.id);
    const isAncestorContext = hasActiveFilters && !isDirectMatch;
    // Auto-expand ancestor context rows while filtering so matched descendants stay visible
    const isCollapsed = hasActiveFilters ? false : Boolean(collapsedSpans[span.id]);
    const isSelected = selectedSpanId === span.id;
    const isCritical = highlightCriticalPath && span.is_critical_path;
    const hasChildren = span.children.length > 0;
    const spanHasError = isSpanError(span);

    const geometry = computeSpanBarGeometry(
      span.start_offset_ms,
      span.duration_ms,
      windowStartMs,
      windowEndMs
    );

    return (
      <div
        key={span.id}
        data-span-id={span.id}
        className={`relative flex items-center h-10 border-b border-border/40 hover:bg-accent/40 transition-colors text-xs select-none ${
          isSelected
            ? "bg-primary/15 hover:bg-primary/20 border-l-2 border-l-primary"
            : isCritical
            ? "bg-amber-500/5 dark:bg-amber-500/10"
            : ""
        } ${isAncestorContext ? "opacity-60" : ""}`}
      >
        {hasChildren && (
          <IconButton
            label={isCollapsed ? `Expand ${span.name} child spans` : `Collapse ${span.name} child spans`}
            aria-expanded={!isCollapsed}
            variant="ghost"
            size="sm"
            onClick={() => toggleCollapse(span.id)}
            style={{ left: `${Math.max(8, span.depth * 20 + 8)}px` }}
            className="absolute z-10 h-5 w-5 p-0 rounded flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </IconButton>
        )}

        <button
          type="button"
          data-testid={`span-row-${span.id}`}
          data-filter-state={
            hasActiveFilters ? (isDirectMatch ? "match" : "ancestor") : "default"
          }
          onClick={() => onSelectSpan(span)}
          className="w-full h-full flex items-center text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {/* Left Column: Span Hierarchy & Info */}
          <div
            className="w-[45%] flex items-center pr-2 overflow-hidden flex-shrink-0"
            style={{ paddingLeft: `${Math.max(8, span.depth * 20 + 8)}px` }}
          >
            <div className="w-5 mr-1 flex-shrink-0" aria-hidden="true" />

            {/* Service Color Pill */}
            <div
              className="h-2.5 w-2.5 rounded-full mr-2 flex-shrink-0"
              style={{ backgroundColor: span.service_color || "#3b82f6" }}
            />

            <span
              className="font-mono text-[11px] font-semibold text-foreground truncate mr-2"
              title={span.name}
            >
              {span.name}
            </span>

            <span className="text-[10px] text-muted-foreground font-mono truncate mr-2">
              {span.service}
            </span>

            {span.status_code && (
              <Badge
                variant="outline"
                className={`text-[9px] h-4 px-1 font-mono mr-1.5 ${
                  span.status_code >= 500
                    ? "text-red-400 border-red-500/40 bg-red-500/10"
                    : span.status_code >= 400
                    ? "text-amber-400 border-amber-500/40 bg-amber-500/10"
                    : "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
                }`}
              >
                {span.status_code}
              </Badge>
            )}

            {spanHasError && (
              <AlertTriangle className="h-3.5 w-3.5 text-red-400 flex-shrink-0 mr-1" aria-hidden="true" />
            )}

            {isCritical && (
              <span title="Critical Path" className="flex items-center">
                <Flame className="h-3.5 w-3.5 text-amber-400 flex-shrink-0 mr-1" aria-hidden="true" />
              </span>
            )}
          </div>

          {/* Right Column: Gantt Timeline Bar */}
          <div className="w-[55%] h-full flex items-center pr-4 pl-2 relative border-l border-border/50 overflow-hidden">
            {geometry.visible && (
              <div
                data-testid={`span-bar-${span.id}`}
                className={`h-5 rounded relative flex items-center transition-all shadow-sm ${
                  isCritical ? "ring-2 ring-amber-400 ring-offset-1 ring-offset-background" : ""
                }`}
                style={{
                  marginLeft: `${geometry.leftPercent}%`,
                  width: `${geometry.widthPercent}%`,
                  backgroundColor: span.service_color || "#3b82f6",
                  minWidth: "6px",
                }}
                title={`${span.name}: ${span.duration_ms}ms (offset +${span.start_offset_ms}ms)`}
              >
                {/* Duration Text label inside or outside bar */}
                <span className="text-[10px] font-mono font-bold text-white px-1.5 truncate drop-shadow">
                  {span.duration_ms >= 1 ? `${span.duration_ms.toFixed(0)}ms` : "<1ms"}
                </span>

                {/* Intra-span Checkpoint Micro-Pills */}
                {span.checkpoints && span.checkpoints.length > 0 && (
                  <div className="absolute inset-0 flex items-center pointer-events-auto">
                    {span.checkpoints.map((cp, idx) => {
                      const cpAbs = span.start_offset_ms + Number(cp.at_ms || 0);
                      if (cpAbs < geometry.clippedStartMs || cpAbs > geometry.clippedEndMs) {
                        return null;
                      }
                      const clippedDuration = Math.max(
                        0.001,
                        geometry.clippedEndMs - geometry.clippedStartMs
                      );
                      const cpPercent = Math.min(
                        100,
                        Math.max(0, ((cpAbs - geometry.clippedStartMs) / clippedDuration) * 100)
                      );

                      return (
                        <div
                          key={idx}
                          className="absolute top-0 bottom-0 w-1 bg-white ring-1 ring-black/40 rounded-full cursor-help hover:w-1.5 hover:bg-amber-300 transition-all z-10"
                          style={{ left: `${cpPercent}%` }}
                          title={`Checkpoint: ${cp.name} (+${cp.at_ms}ms)`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </button>
      </div>
    );
  };

  const dragLeftPercent = dragRange
    ? Math.min(dragRange.startFrac, dragRange.currentFrac) * 100
    : 0;
  const dragWidthPercent = dragRange
    ? Math.abs(dragRange.currentFrac - dragRange.startFrac) * 100
    : 0;

  return (
    <div className="flex flex-col h-full bg-card border border-border rounded-lg overflow-hidden shadow-sm">
      {/* Top Summary Bar & Controls */}
      <div className="p-3 bg-card/80 border-b border-border space-y-2.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <GitBranch className="h-4 w-4 text-primary" />
              <span>Trace:</span>
              <code className="font-mono text-xs text-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                {traceTree.trace_id || "unknown"}
              </code>
            </div>

            <Badge variant="outline" className="font-mono text-xs text-emerald-400 border-emerald-500/30">
              <Clock className="h-3 w-3 mr-1" />
              {traceTree.total_duration_ms.toFixed(1)}ms total
            </Badge>

            <Badge variant="secondary" className="font-mono text-xs">
              {traceTree.span_count} spans
            </Badge>

            <Badge variant="secondary" className="font-mono text-xs">
              {traceTree.service_count} services
            </Badge>

            {traceTree.error_count > 0 && (
              <Badge variant="destructive" className="font-mono text-xs gap-1">
                <AlertTriangle className="h-3 w-3" />
                {traceTree.error_count} {traceTree.error_count === 1 ? "error" : "errors"}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* In-trace Span Search */}
            <div className="relative">
              <Search className="h-3 w-3 text-muted-foreground absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <Input
                value={spanSearch}
                onChange={(event) => setSpanSearch(event.target.value)}
                placeholder="Filter spans..."
                aria-label="Filter spans"
                className="h-7 w-40 pl-7 pr-2 text-xs font-mono"
              />
            </div>

            {/* Errors-Only Toggle */}
            <ToggleButton
              pressed={errorsOnly}
              variant="outline"
              size="sm"
              onClick={() => setErrorsOnly((prev) => !prev)}
              className={`h-7 text-xs gap-1 ${
                errorsOnly
                  ? "bg-rose-500/15 text-rose-300 border-rose-500/40 hover:bg-rose-500/25"
                  : ""
              }`}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Errors Only
            </ToggleButton>

            {/* Timeline Zoom Controls */}
            <div className="flex items-center rounded-md border border-border overflow-hidden">
              <IconButton
                label="Zoom Out"
                variant="ghost"
                size="sm"
                onClick={handleZoomOut}
                disabled={!isZoomed}
                title="Zoom Out"
                className="h-7 px-2 rounded-none text-xs"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </IconButton>
              <IconButton
                label="Zoom In"
                variant="ghost"
                size="sm"
                onClick={handleZoomIn}
                disabled={windowDuration <= minWindowMs + 0.01}
                title="Zoom In"
                className="h-7 px-2 rounded-none border-x border-border text-xs"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </IconButton>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetZoom}
                disabled={!isZoomed}
                className="h-7 px-2 rounded-none text-xs gap-1"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset Zoom
              </Button>
            </div>

            <ToggleButton
              pressed={highlightCriticalPath}
              variant="outline"
              size="sm"
              onClick={() => setHighlightCriticalPath((p) => !p)}
              className={`h-7 text-xs gap-1.5 ${
                highlightCriticalPath ? "bg-amber-500/20 text-amber-400 border-amber-500/40" : ""
              }`}
            >
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              Critical Path
            </ToggleButton>

            <Button type="button" variant="ghost" size="sm" onClick={expandAll} className="h-7 text-xs">
              Expand All
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={collapseAll} className="h-7 text-xs">
              Collapse All
            </Button>
          </div>
        </div>

        {/* Service Color Distribution Pills & Match Counter */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="text-[11px] text-muted-foreground mr-0.5 flex-shrink-0">
              Services:
            </span>
            {traceTree.services.map((svc) => {
              const isActive = selectedServices.has(svc.service);
              const isDimmed = selectedServices.size > 0 && !isActive;
              return (
                <button
                  key={svc.service}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => toggleServiceFilter(svc.service)}
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-mono flex-shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? "bg-primary/15 border-primary/60 text-foreground"
                      : isDimmed
                      ? "bg-muted/20 border-border/40 text-muted-foreground opacity-55 hover:opacity-90"
                      : "bg-muted/40 border-border/60 text-foreground hover:border-primary/50"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: svc.color }}
                  />
                  <span className="font-semibold">{svc.service}</span>
                  <span className="text-muted-foreground text-[10px]">
                    ({svc.span_count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono">
            {isZoomed && (
              <Badge variant="outline" className="text-[10px] font-mono text-primary border-primary/40">
                Window: {formatAxisTick(windowStartMs, windowDuration)} – {formatAxisTick(windowEndMs, windowDuration)}
              </Badge>
            )}
            {hasActiveFilters && (
              <div className="flex items-center gap-1.5">
                <span data-testid="span-match-count" className="text-muted-foreground">
                  {matchedSpanIds.size} / {traceTree.span_count} matches
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-5 px-1.5 text-[10px] gap-0.5"
                >
                  <X className="h-3 w-3" />
                  Clear
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Timeline Axis Header (supports drag-to-zoom) */}
      <div className="flex items-center h-7 bg-muted/50 border-b border-border text-[10px] font-mono text-muted-foreground select-none">
        <div className="w-[45%] pl-4 font-semibold uppercase tracking-wider">
          Span Hierarchy & Service
        </div>
        <div
          ref={axisRef}
          data-testid="waterfall-timeline-axis"
          onMouseDown={handleAxisMouseDown}
          title="Drag across timeline to zoom into a time range"
          className="w-[55%] h-full pr-4 pl-2 flex items-center justify-between border-l border-border/50 relative cursor-crosshair"
        >
          {axisTicks.map((tick, index) => (
            <span key={index} data-testid={`timeline-tick-${index}`}>
              {tick}
            </span>
          ))}
          {dragRange && dragWidthPercent > 0 && (
            <div
              className="absolute inset-y-0 bg-primary/25 border-x border-primary pointer-events-none"
              style={{
                left: `${dragLeftPercent}%`,
                width: `${dragWidthPercent}%`,
              }}
            />
          )}
        </div>
      </div>

      {/* Waterfall Spans Scrollable Container */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto"
        data-testid="trace-waterfall-scroll"
      >
        {hasActiveFilters && matchedSpanIds.size === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-2">
            <Search className="h-8 w-8 text-muted-foreground/40" />
            <p className="text-sm font-medium">No spans match the current filters</p>
            <Button type="button" variant="outline" size="sm" onClick={clearFilters} className="h-7 text-xs">
              Clear Filters
            </Button>
          </div>
        ) : (
          <div style={{ height: `${totalHeight}px`, position: "relative" }}>
            <div style={{ transform: `translateY(${offsetY}px)` }}>
              {renderedSpans.map((span) => renderSpanRow(span))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
