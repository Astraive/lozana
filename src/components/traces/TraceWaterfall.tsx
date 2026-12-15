import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ToggleButton } from "@/components/ui/toggle-button";
import {
  ChevronRight,
  ChevronDown,
  Clock,
  GitBranch,
  AlertTriangle,
  Flame,
  Search,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from "lucide-react";
import type { TraceTree, TraceSpan } from "@/lib/traces/trace-builder";
import {
  clampZoomWindow,
  filterTraceTree,
  flattenVisibleSpans,
  formatAxisTickMs,
  formatSpanDuration,
  getDurationLabelPlacement,
  getIndentedPaddingPx,
  getNextErrorSpan,
  isErrorSpan,
  zoomInWindow,
  zoomOutWindow,
  type ZoomWindow,
} from "@/lib/traces/waterfall-utils";

const ROW_HEIGHT = 40; // Matches h-10 (2.5rem = 40px)
const DEFAULT_VIEWPORT_HEIGHT = 600;
const OVERSCAN = 10;

export interface TraceWaterfallActions {
  focusSearch: () => void;
  clearSearch: () => void;
  hasActiveSearch: () => boolean;
  isSearchFocused: () => boolean;
  blurSearch: () => void;
  jumpToNextError: () => void;
  collapseOrSelectParent: (spanId: string) => void;
  expandOrSelectFirstChild: (spanId: string) => void;
}

export interface TraceWaterfallProps {
  traceTree: TraceTree;
  selectedSpanId?: string;
  onSelectSpan: (span: TraceSpan) => void;
  onVisibleSpansChange?: (visibleSpans: TraceSpan[]) => void;
  actionsRef?: React.MutableRefObject<TraceWaterfallActions | null>;
}

const DEFAULT_HIERARCHY_WIDTH = 44;
const MIN_HIERARCHY_WIDTH = 25;
const MAX_HIERARCHY_WIDTH = 65;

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

export const TraceWaterfall = memo(function TraceWaterfall({
  traceTree,
  selectedSpanId,
  onSelectSpan,
  onVisibleSpansChange,
  actionsRef,
}: TraceWaterfallProps) {
  const [collapsedSpans, setCollapsedSpans] = useState<Record<string, boolean>>({});
  const [prevTraceId, setPrevTraceId] = useState(traceTree.trace_id);
  const [highlightCriticalPath, setHighlightCriticalPath] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [errorOnly, setErrorOnly] = useState(false);
  const [selectedServices, setSelectedServices] = useState<Set<string>>(() => new Set());
  const [zoomWindow, setZoomWindow] = useState<ZoomWindow | null>(null);
  const [brushRange, setBrushRange] = useState<{ startFrac: number; endFrac: number } | null>(
    null
  );
  const [hierarchyWidthPercent, setHierarchyWidthPercent] = useState(DEFAULT_HIERARCHY_WIDTH);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Reset collapse, scroll, zoom, and filters when switching to a different trace
  if (prevTraceId !== traceTree.trace_id) {
    setPrevTraceId(traceTree.trace_id);
    setCollapsedSpans({});
    setScrollTop(0);
    setSearchQuery("");
    setErrorOnly(false);
    setSelectedServices(new Set());
    setZoomWindow(null);
    setBrushRange(null);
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const axisTrackRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const totalDuration = Math.max(1, traceTree.total_duration_ms);
  const viewStart = zoomWindow ? zoomWindow.startMs : 0;
  const viewEnd = zoomWindow ? zoomWindow.endMs : totalDuration;
  const viewDuration = Math.max(1, viewEnd - viewStart);
  const isZoomed = zoomWindow !== null;

  const filterResult = useMemo(
    () =>
      filterTraceTree(traceTree.root_spans, {
        searchQuery,
        errorOnly,
        selectedServices,
      }),
    [traceTree.root_spans, searchQuery, errorOnly, selectedServices]
  );

  const { visibleIds, matchedIds, ancestorsById, parentById, hasActiveFilters } = filterResult;

  const visibleSpans = useMemo(
    () =>
      flattenVisibleSpans(
        traceTree.root_spans,
        hasActiveFilters ? {} : collapsedSpans,
        visibleIds
      ),
    [traceTree.root_spans, collapsedSpans, visibleIds, hasActiveFilters]
  );

  const spanById = useMemo(() => {
    const map = new Map<string, TraceSpan>();
    for (const span of traceTree.all_spans) {
      map.set(span.id, span);
    }
    return map;
  }, [traceTree.all_spans]);

  const allErrorSpans = useMemo(
    () => traceTree.all_spans.filter(isErrorSpan),
    [traceTree.all_spans]
  );

  const effectiveErrorCount = Math.max(traceTree.error_count, allErrorSpans.length);

  // Keep parent page synchronized with the ordered list of visible spans.
  useEffect(() => {
    onVisibleSpansChange?.(visibleSpans);
  }, [onVisibleSpansChange, visibleSpans]);

  // Scroll the selected row into view when selection changes.
  useEffect(() => {
    if (!selectedSpanId) return;
    const rowEl = rowRefs.current.get(selectedSpanId);
    rowEl?.scrollIntoView?.({ block: "nearest" });
  }, [selectedSpanId]);

  const toggleCollapse = useCallback((spanId: string) => {
    setCollapsedSpans((prev) => ({ ...prev, [spanId]: !prev[spanId] }));
  }, []);

  const expandAll = useCallback(() => setCollapsedSpans({}), []);

  const collapseAll = useCallback(() => {
    const all: Record<string, boolean> = {};
    for (const s of traceTree.all_spans) {
      if (s.children.length > 0) all[s.id] = true;
    }
    setCollapsedSpans(all);
  }, [traceTree.all_spans]);

  const toggleServiceFilter = useCallback((serviceName: string) => {
    setSelectedServices((prev) => {
      const next = new Set(prev);
      if (next.has(serviceName)) {
        next.delete(serviceName);
      } else {
        next.add(serviceName);
      }
      return next;
    });
  }, []);

  const clearAllFilters = useCallback(() => {
    setSearchQuery("");
    setErrorOnly(false);
    setSelectedServices(new Set());
  }, []);

  const handleJumpToNextError = useCallback(() => {
    const filteredErrors = visibleSpans.filter(isErrorSpan);
    let target = getNextErrorSpan(filteredErrors, selectedSpanId);

    if (!target && allErrorSpans.length > 0) {
      // If active search/service filters hid all errors, clear them so the error span is visible.
      if (searchQuery.trim().length > 0 || selectedServices.size > 0) {
        setSearchQuery("");
        setSelectedServices(new Set());
      }
      target = getNextErrorSpan(allErrorSpans, selectedSpanId);
    }

    if (!target) return;

    const ancestors = ancestorsById.get(target.id) ?? [];
    if (ancestors.length > 0) {
      setCollapsedSpans((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const ancestorId of ancestors) {
          if (next[ancestorId]) {
            next[ancestorId] = false;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }

    onSelectSpan(target);
  }, [
    visibleSpans,
    selectedSpanId,
    allErrorSpans,
    searchQuery,
    selectedServices.size,
    ancestorsById,
    onSelectSpan,
  ]);

  const collapseOrSelectParent = useCallback(
    (spanId: string) => {
      const span = spanById.get(spanId);
      if (!span) return;
      const hasVisibleChild = span.children.some((c) => visibleIds.has(c.id));
      if (hasVisibleChild && !collapsedSpans[span.id]) {
        setCollapsedSpans((prev) => ({ ...prev, [span.id]: true }));
        return;
      }
      const parentId = parentById.get(span.id);
      if (parentId && visibleIds.has(parentId)) {
        const parentSpan = spanById.get(parentId);
        if (parentSpan) onSelectSpan(parentSpan);
      }
    },
    [spanById, visibleIds, collapsedSpans, parentById, onSelectSpan]
  );

  const expandOrSelectFirstChild = useCallback(
    (spanId: string) => {
      const span = spanById.get(spanId);
      if (!span) return;
      const visibleChildren = span.children.filter((c) => visibleIds.has(c.id));
      if (visibleChildren.length === 0) return;
      if (collapsedSpans[span.id]) {
        setCollapsedSpans((prev) => ({ ...prev, [span.id]: false }));
        return;
      }
      onSelectSpan(visibleChildren[0]);
    },
    [spanById, visibleIds, collapsedSpans, onSelectSpan]
  );

  // Register imperative actions for page-level keyboard shortcuts.
  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      focusSearch: () => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      },
      clearSearch: () => setSearchQuery(""),
      hasActiveSearch: () => searchQuery.trim().length > 0,
      isSearchFocused: () =>
        typeof document !== "undefined" && document.activeElement === searchInputRef.current,
      blurSearch: () => searchInputRef.current?.blur(),
      jumpToNextError: handleJumpToNextError,
      collapseOrSelectParent,
      expandOrSelectFirstChild,
    };
    return () => {
      actionsRef.current = null;
    };
  }, [
    actionsRef,
    searchQuery,
    handleJumpToNextError,
    collapseOrSelectParent,
    expandOrSelectFirstChild,
  ]);

  // Zoom toolbar handlers
  const handleZoomIn = useCallback(() => {
    const current = zoomWindow ?? { startMs: 0, endMs: totalDuration };
    setZoomWindow(zoomInWindow(current, totalDuration));
  }, [zoomWindow, totalDuration]);

  const handleZoomOut = useCallback(() => {
    if (!zoomWindow) return;
    setZoomWindow(zoomOutWindow(zoomWindow, totalDuration));
  }, [zoomWindow, totalDuration]);

  const handleResetZoom = useCallback(() => {
    setZoomWindow(null);
  }, []);

  // Draggable column divider handler
  const handleColumnDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPercent = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(
        MAX_HIERARCHY_WIDTH,
        Math.max(MIN_HIERARCHY_WIDTH, rawPercent)
      );
      setHierarchyWidthPercent(clamped);
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  }, []);

  // Timeline axis click-and-drag brushing handler
  const handleAxisMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const track = axisTrackRef.current;
      if (!track) return;
      e.preventDefault();

      const getFrac = (clientX: number) => {
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      };

      const startFrac = getFrac(e.clientX);
      let latestEndFrac = startFrac;
      setBrushRange({ startFrac, endFrac: startFrac });

      const handleMouseMove = (moveEvent: MouseEvent) => {
        latestEndFrac = getFrac(moveEvent.clientX);
        setBrushRange({ startFrac, endFrac: latestEndFrac });
      };

      const handleMouseUp = () => {
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
        setBrushRange(null);

        const minFrac = Math.min(startFrac, latestEndFrac);
        const maxFrac = Math.max(startFrac, latestEndFrac);
        if (maxFrac - minFrac >= 0.02) {
          const nextStart = viewStart + minFrac * viewDuration;
          const nextEnd = viewStart + maxFrac * viewDuration;
          setZoomWindow(clampZoomWindow(nextStart, nextEnd, totalDuration));
        }
      };

      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [viewStart, viewDuration, totalDuration]
  );

  const axisTicks = useMemo(
    () => [
      viewStart,
      viewStart + viewDuration * 0.25,
      viewStart + viewDuration * 0.5,
      viewStart + viewDuration * 0.75,
      viewEnd,
    ],
    [viewStart, viewDuration, viewEnd]
  );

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
    if (!visibleIds.has(span.id)) return null;

    const isDirectMatch = !hasActiveFilters || matchedIds.has(span.id);
    const isAncestorContext = hasActiveFilters && !isDirectMatch;
    const isCollapsed = hasActiveFilters ? false : Boolean(collapsedSpans[span.id]);
    const isSelected = selectedSpanId === span.id;
    const isCritical = highlightCriticalPath && span.is_critical_path;
    const isError = isErrorSpan(span);
    const visibleChildren = span.children.filter((c) => visibleIds.has(c.id));
    const hasChildren = visibleChildren.length > 0;

    const geometry = computeSpanBarGeometry(
      span.start_offset_ms,
      span.duration_ms,
      viewStart,
      viewEnd
    );
    const durationLabel = formatSpanDuration(span.duration_ms);
    const labelPlacement = getDurationLabelPlacement(
      geometry.leftPercent,
      geometry.widthPercent
    );

    return (
      <div
        key={span.id}
        ref={(el) => {
          if (el) {
            rowRefs.current.set(span.id, el);
          } else {
            rowRefs.current.delete(span.id);
          }
        }}
        role="row"
        data-span-id={span.id}
        data-selected={isSelected ? "true" : "false"}
        className={`relative flex items-center h-10 border-b border-border/40 hover:bg-primary/10 transition-colors text-xs select-none ${
          isSelected
            ? "bg-primary/20 border-l-2 border-l-primary hover:bg-primary/25"
            : isCritical
            ? "bg-amber-500/5"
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
            style={{ left: `${getIndentedPaddingPx(span.depth)}px` }}
            className="absolute z-10 h-5 w-5 p-0 rounded flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          data-selected={isSelected ? "true" : "false"}
          data-testid={`span-row-${span.id}`}
          data-filter-state={
            hasActiveFilters ? (isDirectMatch ? "match" : "ancestor") : "default"
          }
          onClick={() => onSelectSpan(span)}
          className="w-full h-full flex items-center text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {/* Left Column: Span Hierarchy & Info */}
          <div
            className="flex items-center pr-2 overflow-hidden shrink-0 h-full"
            style={{
              width: `${hierarchyWidthPercent}%`,
              paddingLeft: `${getIndentedPaddingPx(span.depth)}px`,
            }}
          >
            <div className="w-5 mr-1 shrink-0" aria-hidden="true" />

            {/* Service Color Dot */}
            <div
              className="h-2 w-2 rounded-full mr-1.5 shrink-0"
              style={{ backgroundColor: span.service_color || "#3b82f6" }}
            />

            {isError && (
              <AlertTriangle className="h-3.5 w-3.5 text-red-400 shrink-0 mr-1" aria-hidden="true" />
            )}

            <span
              className={`font-mono text-[11px] truncate mr-1.5 ${
                isSelected ? "font-semibold text-foreground" : "font-medium text-foreground/90"
              }`}
              title={`${span.name} (${span.service})`}
            >
              {span.name}
            </span>

            {span.status_code && (
              <Badge
                variant="outline"
                className={`text-[9px] h-4 px-1 font-mono ml-auto mr-1 shrink-0 ${
                  span.status_code >= 500
                    ? "text-red-300 border-red-500/40 bg-red-500/15"
                    : span.status_code >= 400
                    ? "text-amber-300 border-amber-500/40 bg-amber-500/15"
                    : "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
                }`}
              >
                {span.status_code >= 400 ? `HTTP ${span.status_code}` : span.status_code}
              </Badge>
            )}

            {isCritical && (
              <span title="Critical Path" className="flex items-center shrink-0">
                <Flame className="h-3 w-3 text-amber-400 shrink-0" aria-hidden="true" />
              </span>
            )}
          </div>

          {/* Column Divider Gutter */}
          <div className="w-1.5 h-full border-x border-border/50 shrink-0" />

          {/* Right Column: Gantt Timeline Bar */}
          <div className="flex-1 h-full flex items-center pr-3 pl-2 relative overflow-hidden">
            {geometry.visible && (
              <div className="relative w-full h-full flex items-center">
                {labelPlacement === "outside-left" && (
                  <span
                    data-duration-placement="outside-left"
                    className={`absolute font-mono text-[10px] whitespace-nowrap pointer-events-none select-none ${
                      isError ? "text-red-300 font-medium" : "text-muted-foreground"
                    }`}
                    style={{
                      right: `calc(${Math.max(0, 100 - geometry.leftPercent)}% + 6px)`,
                    }}
                  >
                    {durationLabel}
                  </span>
                )}

                {/* Timeline Bar */}
                <div
                  data-testid={`span-bar-${span.id}`}
                  className={`h-4 rounded-sm relative flex items-center transition-[box-shadow] shadow-sm ${
                    isCritical
                      ? "ring-1 ring-amber-400/90 ring-offset-1 ring-offset-background"
                      : ""
                  }`}
                  style={{
                    marginLeft: `${geometry.leftPercent}%`,
                    width: `${geometry.widthPercent}%`,
                    backgroundColor: isError
                      ? "#ef4444"
                      : span.service_color || "#3b82f6",
                    minWidth: "6px",
                  }}
                  title={`${span.name}: ${span.duration_ms}ms (offset +${span.start_offset_ms}ms)`}
                >
                  {labelPlacement === "inside" && (
                    <span
                      data-duration-placement="inside"
                      className="text-[10px] font-mono font-bold text-white px-1.5 truncate drop-shadow pointer-events-none"
                    >
                      {durationLabel}
                    </span>
                  )}

                  {/* Intra-span Checkpoint Micro-Markers */}
                  {span.checkpoints && span.checkpoints.length > 0 && (
                    <div className="absolute inset-0 flex items-center pointer-events-auto">
                      {span.checkpoints.map((cp, idx) => {
                        const cpAbsMs = span.start_offset_ms + Number(cp.at_ms || 0);
                        if (
                          cpAbsMs < geometry.clippedStartMs ||
                          cpAbsMs > geometry.clippedEndMs
                        ) {
                          return null;
                        }
                        const clippedDur = Math.max(
                          0.001,
                          geometry.clippedEndMs - geometry.clippedStartMs
                        );
                        const cpPercent = Math.min(
                          100,
                          Math.max(
                            0,
                            ((cpAbsMs - geometry.clippedStartMs) / clippedDur) * 100
                          )
                        );

                        return (
                          <div
                            key={idx}
                            className="absolute top-0 bottom-0 w-[2px] bg-white/90 ring-1 ring-black/40 rounded-full cursor-help hover:w-1 hover:bg-amber-300 transition-all z-10"
                            style={{ left: `${cpPercent}%` }}
                            title={`Checkpoint: ${cp.name} (+${cp.at_ms}ms)`}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
                {labelPlacement === "outside-right" && (
                  <span
                    data-duration-placement="outside-right"
                    className={`ml-2 font-mono text-[10px] whitespace-nowrap shrink-0 pointer-events-none select-none ${
                      isError ? "text-red-300 font-medium" : "text-muted-foreground"
                    }`}
                  >
                    {durationLabel}
                  </span>
                )}
              </div>
            )}
          </div>
        </button>
      </div>
    );
  };

  const brushLeft = brushRange
    ? Math.min(brushRange.startFrac, brushRange.endFrac) * 100
    : 0;
  const brushWidth = brushRange
    ? Math.abs(brushRange.endFrac - brushRange.startFrac) * 100
    : 0;

  return (
    <div
      ref={containerRef}
      className="flex flex-col h-full bg-card border border-border rounded-lg overflow-hidden shadow-sm"
    >
      {/* Top Triage Toolbar */}
      <div className="px-3 py-2.5 bg-card/90 border-b border-border space-y-2 shrink-0">
        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Left Trace Summary + Error Triage Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <GitBranch className="h-3.5 w-3.5 text-primary shrink-0" />
              <code className="font-mono text-xs text-foreground">
                {traceTree.trace_id || "unknown"}
              </code>
            </div>

            <Badge
              variant="outline"
              className="font-mono text-[11px] text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
            >
              <Clock className="h-3 w-3 mr-1" />
              {traceTree.total_duration_ms.toFixed(1)}ms total
            </Badge>

            <span className="text-[11px] font-mono text-muted-foreground">
              {traceTree.span_count} spans
            </span>

            {effectiveErrorCount > 0 && (
              <>
                <button
                  type="button"
                  aria-pressed={errorOnly}
                  onClick={() => setErrorOnly((prev) => !prev)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-medium flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    errorOnly
                      ? "bg-red-500/30 text-red-200 border-red-400 shadow-sm"
                      : "bg-red-500/15 text-red-400 border-red-500/30 hover:bg-red-500/25"
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                  {effectiveErrorCount} {effectiveErrorCount === 1 ? "error" : "errors"}
                </button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleJumpToNextError}
                  className="h-6 px-2 text-[11px] gap-1"
                  title="Jump to next error span (e)"
                >
                  Next Error
                  <ChevronDown className="h-3 w-3" />
                </Button>
              </>
            )}
          </div>

          {/* Right Search, Tree & Zoom Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="relative flex items-center">
              <Search className="h-3 w-3 text-muted-foreground absolute left-2 pointer-events-none" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label="Filter spans"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter spans..."
                className="w-36 sm:w-44 h-7 bg-background border border-input rounded-md pl-7 pr-6 text-[11px] font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Clear span search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-1.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : (
                <kbd className="absolute right-1.5 px-1 rounded bg-background border border-border text-[10px] font-mono text-muted-foreground pointer-events-none">
                  /
                </kbd>
              )}
            </div>

            <ToggleButton
              pressed={errorOnly}
              variant="outline"
              size="sm"
              onClick={() => setErrorOnly((prev) => !prev)}
              className={`h-7 px-2 text-[11px] gap-1 ${
                errorOnly
                  ? "bg-rose-500/15 text-rose-300 border-rose-500/40 hover:bg-rose-500/25"
                  : ""
              }`}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Errors Only
            </ToggleButton>

            <ToggleButton
              pressed={highlightCriticalPath}
              variant="outline"
              size="sm"
              onClick={() => setHighlightCriticalPath((p) => !p)}
              className={`h-7 px-2 text-[11px] gap-1 ${
                highlightCriticalPath
                  ? "bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25"
                  : ""
              }`}
            >
              <Flame className="h-3 w-3" aria-hidden="true" />
              Critical Path
            </ToggleButton>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={expandAll}
              className="h-7 px-2 text-[11px]"
            >
              Expand All
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={collapseAll}
              className="h-7 px-2 text-[11px]"
            >
              Collapse All
            </Button>

            <div className="flex items-center gap-0.5 border border-border rounded-md p-0.5 bg-background/60">
              <IconButton
                label="Zoom In"
                variant="ghost"
                size="sm"
                onClick={handleZoomIn}
                title="Zoom in timeline"
                className="h-6 w-6 p-0"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </IconButton>
              <IconButton
                label="Zoom Out"
                variant="ghost"
                size="sm"
                onClick={handleZoomOut}
                disabled={!isZoomed}
                title="Zoom out timeline"
                className="h-6 w-6 p-0"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </IconButton>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetZoom}
                disabled={!isZoomed}
                title="Reset timeline zoom"
                className="h-6 px-1.5 text-[11px] gap-1"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset Zoom
              </Button>
            </div>
          </div>
        </div>

        {/* Service Multi-Select Filter Pills & Match Counter */}
        <div className="flex items-center justify-between gap-2 flex-wrap pb-0.5">
          <div className="flex items-center flex-wrap gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mr-1 shrink-0">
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
                  className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono shrink-0 border transition-colors cursor-pointer ${
                    isActive
                      ? "bg-primary/20 text-foreground border-primary/60 shadow-sm"
                      : isDimmed
                      ? "bg-background/40 text-muted-foreground border-border/50 opacity-55 hover:opacity-90"
                      : "bg-background/60 text-muted-foreground border-border hover:text-foreground hover:border-border/80"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: svc.color }}
                  />
                  <span>{svc.service}</span>
                  <span className="text-[10px] opacity-80">({svc.span_count})</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
            {hasActiveFilters && (
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="span-match-count"
                  className="text-[11px] font-mono text-primary bg-primary/10 border border-primary/30 rounded px-1.5 py-0.5"
                >
                  {matchedIds.size} / {traceTree.span_count} matches
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearAllFilters}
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

      {/* Timeline Axis Header */}
      <div className="flex items-center h-8 bg-background/80 border-b border-border text-[10px] font-mono text-muted-foreground select-none shrink-0">
        <div
          className="pl-3 pr-2 font-sans font-medium text-[11px] text-foreground/80 truncate shrink-0"
          style={{ width: `${hierarchyWidthPercent}%` }}
        >
          Span Hierarchy &amp; Service
        </div>

        {/* Draggable Column Splitter Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize hierarchy and timeline columns"
          aria-valuenow={Math.round(hierarchyWidthPercent)}
          aria-valuemin={MIN_HIERARCHY_WIDTH}
          aria-valuemax={MAX_HIERARCHY_WIDTH}
          onMouseDown={handleColumnDividerMouseDown}
          title="Drag to resize columns"
          className="w-1.5 h-full cursor-col-resize flex items-center justify-center border-x border-border hover:bg-primary/30 transition-colors shrink-0"
        >
          <div className="w-0.5 h-3.5 bg-muted-foreground/50 rounded-full" />
        </div>

        {/* Interactive Millisecond Ruler (Click-and-drag to zoom) */}
        <div
          ref={axisTrackRef}
          data-testid="waterfall-timeline-axis"
          onMouseDown={handleAxisMouseDown}
          title="Drag across timeline to zoom"
          className="flex-1 h-full relative px-3 flex items-center justify-between cursor-crosshair overflow-hidden"
        >
          {isZoomed && (
            <div className="absolute inset-0 bg-primary/10 border-x border-primary/30 pointer-events-none" />
          )}

          {brushRange && brushWidth > 0 && (
            <div
              data-testid="timeline-brush-selection"
              className="absolute inset-y-0 bg-primary/25 border-x border-primary pointer-events-none"
              style={{
                left: `${brushLeft}%`,
                width: `${brushWidth}%`,
              }}
            />
          )}

          {axisTicks.map((tick, idx) => (
            <span
              key={idx}
              data-testid={`timeline-tick-${idx}`}
              className={`relative z-10 pointer-events-none ${
                isZoomed && idx === 2 ? "text-primary font-semibold" : ""
              }`}
            >
              {formatAxisTickMs(tick)}
            </span>
          ))}
        </div>
      </div>

      {/* Waterfall Spans Scrollable Container */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto min-h-0"
        role="table"
        aria-label="Trace waterfall"
        data-testid="trace-waterfall-scroll"
      >
        {visibleSpans.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-2">
            <Search className="h-8 w-8 text-muted-foreground/40" />
            <p className="text-sm font-medium text-foreground">
              No spans match the active filters
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearAllFilters}
              className="h-7 text-xs"
            >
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

      {/* Slim Bottom Keyboard Hint Bar */}
      <footer className="h-7 px-3 border-t border-border bg-background/80 flex items-center justify-between gap-2 text-[11px] text-muted-foreground shrink-0">
        <div className="flex items-center gap-2 font-mono whitespace-nowrap overflow-hidden">
          <span>
            <kbd className="text-foreground/90">j / k</kbd> Step
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="text-foreground/90">Left / Right</kbd> Collapse
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="text-foreground/90">e</kbd> Next error
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="text-foreground/90">/</kbd> Search
          </span>
        </div>

        <div className="flex items-center gap-2.5 font-mono whitespace-nowrap shrink-0">
          {isZoomed && (
            <span className="text-primary" data-testid="zoom-range-indicator">
              {formatAxisTickMs(viewStart)} – {formatAxisTickMs(viewEnd)}
            </span>
          )}
          <span data-testid="visible-spans-count">
            Showing {visibleSpans.length} of {traceTree.span_count} spans
          </span>
        </div>
      </footer>
    </div>
  );
});
