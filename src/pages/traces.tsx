import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useTraceEvents, useQueryEvents } from "@/lib/hooks";
import { lqlStringLiteral } from "@/lib/lql/query-contract";
import { buildTraceTree, type TraceSpan } from "@/lib/traces/trace-builder";
import {
  TraceWaterfall,
  type TraceWaterfallActions,
} from "@/components/traces/TraceWaterfall";
import { SpanDetailPanel } from "@/components/traces/SpanDetailPanel";
import { isEditableEventTarget } from "@/lib/traces/waterfall-utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Search,
  GitBranch,
  Sparkles,
  ArrowRight,
  RefreshCw,
  AlertTriangle,
  X,
} from "lucide-react";

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";
const DEFAULT_INSPECTOR_WIDTH = 38;
const MIN_INSPECTOR_WIDTH = 26;
const MAX_INSPECTOR_WIDTH = 55;

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true;
    }
    return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };
    mql.addEventListener?.("change", handleChange);
    return () => {
      mql.removeEventListener?.("change", handleChange);
    };
  }, []);

  return isDesktop;
}

interface TraceSearchFormProps {
  traceId: string;
  loading: boolean;
  onSearch: (traceId: string) => void;
}

function TraceSearchForm({ traceId, loading, onSearch }: TraceSearchFormProps) {
  const [searchInput, setSearchInput] = useState(traceId);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanTraceId = searchInput.trim();
    if (cleanTraceId || traceId) onSearch(cleanTraceId);
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-2 max-w-md w-full">
      <div className="relative flex-1">
        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Search by Trace ID (e.g. tr_8f9a2e...)"
          className="pl-8 pr-7 text-xs h-8 font-mono"
        />
        {(searchInput || traceId) && (
          <button
            type="button"
            aria-label="Clear trace search"
            onClick={() => {
              setSearchInput("");
              if (traceId) onSearch("");
            }}
            className="absolute right-2 top-2 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <Button type="submit" size="sm" className="h-8 text-xs gap-1.5" disabled={loading}>
        {loading ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Search className="h-3.5 w-3.5" />
        )}
        Lookup Trace
      </Button>
    </form>
  );
}

export default function TracesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();

  const activeTraceId = searchParams.get("trace_id")?.trim() ?? "";
  const activeService = searchParams.get("service")?.trim() ?? "";
  const [selectedSpan, setSelectedSpan] = useState<TraceSpan | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [visibleSpans, setVisibleSpans] = useState<TraceSpan[] | null>(null);
  const [inspectorWidthPercent, setInspectorWidthPercent] = useState(DEFAULT_INSPECTOR_WIDTH);
  const [previousTraceId, setPreviousTraceId] = useState(activeTraceId);
  if (previousTraceId !== activeTraceId) {
    setPreviousTraceId(activeTraceId);
    setSelectedSpan(null);
    setInspectorOpen(false);
    setVisibleSpans(null);
  }

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const waterfallActionsRef = useRef<TraceWaterfallActions | null>(null);

  const selectedSpanForTrace =
    selectedSpan?.trace_id === activeTraceId ? selectedSpan : null;
  const isInspectorVisible = inspectorOpen && selectedSpanForTrace !== null;

  // TanStack query for trace events
  const traceQuery = useTraceEvents(activeTraceId);

  // Fetch recent active traces for quick suggestions, filtered by active service when present
  const recentTracesLql = activeService
    ? `from events | where trace_id != "" | where service = ${lqlStringLiteral(activeService)} | summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id, service | sort max_duration_ms desc | take 6`
    : 'from events | where trace_id != "" | summarize event_count = count(), max_duration_ms = max(duration_ms) by trace_id, service | sort max_duration_ms desc | take 6';

  const recentTracesQuery = useQueryEvents(
    recentTracesLql,
    {},
    6,
    !activeTraceId
  );

  const handleSearch = (traceId: string) => {
    const next = new URLSearchParams(searchParams);
    if (traceId) {
      next.set("trace_id", traceId);
    } else {
      next.delete("trace_id");
    }
    setSearchParams(next);
  };

  const handleClearServiceFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("service");
    setSearchParams(next);
  };

  const handleSelectTraceSuggestion = (traceId: string) => {
    handleSearch(traceId);
  };

  const events = traceQuery.data?.rows;
  const traceTree = useMemo(() => buildTraceTree(events ?? []), [events]);

  const effectiveVisibleSpans = visibleSpans ?? traceTree.all_spans;

  const currentSpanIndex = useMemo(() => {
    if (!selectedSpanForTrace) return -1;
    return effectiveVisibleSpans.findIndex((s) => s.id === selectedSpanForTrace.id);
  }, [effectiveVisibleSpans, selectedSpanForTrace]);

  const hasPreviousSpan = currentSpanIndex > 0;
  const hasNextSpan =
    currentSpanIndex >= 0 && currentSpanIndex < effectiveVisibleSpans.length - 1;

  const spanPositionLabel =
    currentSpanIndex >= 0 && effectiveVisibleSpans.length > 0
      ? `${currentSpanIndex + 1} / ${effectiveVisibleSpans.length}`
      : undefined;

  const handleSelectSpan = useCallback(
    (span: TraceSpan) => {
      setSelectedSpan(span);
      setInspectorOpen(true);
    },
    [setSelectedSpan, setInspectorOpen]
  );

  const handleStepSpan = useCallback(
    (delta: 1 | -1) => {
      if (effectiveVisibleSpans.length === 0) return;
      let nextIndex: number;
      if (currentSpanIndex < 0) {
        nextIndex = delta > 0 ? 0 : effectiveVisibleSpans.length - 1;
      } else {
        nextIndex = Math.min(
          effectiveVisibleSpans.length - 1,
          Math.max(0, currentSpanIndex + delta)
        );
      }
      const nextSpan = effectiveVisibleSpans[nextIndex];
      if (nextSpan) {
        setSelectedSpan(nextSpan);
        setInspectorOpen(true);
      }
    },
    [effectiveVisibleSpans, currentSpanIndex, setSelectedSpan, setInspectorOpen]
  );

  const handlePreviousSpan = useCallback(() => {
    if (!hasPreviousSpan) return;
    handleStepSpan(-1);
  }, [hasPreviousSpan, handleStepSpan]);

  const handleNextSpan = useCallback(() => {
    if (!hasNextSpan) return;
    handleStepSpan(1);
  }, [hasNextSpan, handleStepSpan]);

  // Draggable split-pane divider between waterfall and docked inspector
  const handlePaneDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightWidthPercent = ((rect.right - moveEvent.clientX) / rect.width) * 100;
      const clamped = Math.min(
        MAX_INSPECTOR_WIDTH,
        Math.max(MIN_INSPECTOR_WIDTH, rightWidthPercent)
      );
      setInspectorWidthPercent(clamped);
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  }, []);

  // Global keyboard navigation when viewing a loaded trace
  const eventCount = events?.length ?? 0;
  useEffect(() => {
    if (!activeTraceId || eventCount === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const actions = waterfallActionsRef.current;

      if (event.key === "Escape") {
        if (actions?.isSearchFocused()) {
          event.preventDefault();
          if (actions.hasActiveSearch()) {
            actions.clearSearch();
          } else {
            actions.blurSearch();
          }
          return;
        }
        if (isInspectorVisible) {
          event.preventDefault();
          setInspectorOpen(false);
          return;
        }
        if (actions?.hasActiveSearch()) {
          event.preventDefault();
          actions.clearSearch();
        }
        return;
      }

      if (isEditableEventTarget(event.target)) return;

      if (event.key === "/") {
        event.preventDefault();
        actions?.focusSearch();
        return;
      }

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        handleStepSpan(1);
        return;
      }

      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        handleStepSpan(-1);
        return;
      }

      if (event.key === "ArrowLeft" && selectedSpanForTrace) {
        event.preventDefault();
        actions?.collapseOrSelectParent(selectedSpanForTrace.id);
        return;
      }

      if (event.key === "ArrowRight" && selectedSpanForTrace) {
        event.preventDefault();
        actions?.expandOrSelectFirstChild(selectedSpanForTrace.id);
        return;
      }

      if (event.key === "e") {
        event.preventDefault();
        actions?.jumpToNextError();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    activeTraceId,
    eventCount,
    isInspectorVisible,
    selectedSpanForTrace,
    handleStepSpan,
  ]);

  const handleReconstructCortex = useCallback(
    (id: string) => {
      navigate(`/incidents?incident_id=${encodeURIComponent(id)}`);
    },
    [navigate]
  );

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] space-y-3 pb-2">
      {/* Header & Search Bar */}
      <div className="flex items-center justify-between gap-4 border-b border-border pb-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
            <GitBranch className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight truncate">
              Trace &amp; Waterfall Explorer
            </h1>
            <p className="text-xs text-muted-foreground truncate">
              Intra-span micro-Gantt timelines, critical execution paths, and checkpoint milestones
            </p>
          </div>
        </div>

        {/* Trace ID Search Form */}
        <TraceSearchForm
          key={activeTraceId}
          traceId={activeTraceId}
          loading={traceQuery.isLoading}
          onSearch={handleSearch}
        />
      </div>

      {/* Main Workspace */}
      <div className="flex-1 overflow-hidden min-h-0">
        {!activeTraceId ? (
          /* Empty Search State with Quick Suggestions */
          <div className="h-full flex flex-col items-center justify-center space-y-6 max-w-xl mx-auto text-center p-6">
            <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center text-primary">
              <GitBranch className="h-8 w-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-lg font-bold">Inspect Distributed Traces</h2>
              <p className="text-xs text-muted-foreground">
                Enter a <code>trace_id</code> above to reconstruct the entire parent-child span hierarchy and visualize checkpoint milestones on the micro-Gantt waterfall.
              </p>
            </div>

            {/* Active Service Filter Badge */}
            {activeService && (
              <div className="w-full flex items-center justify-center">
                <Badge
                  variant="secondary"
                  className="text-xs font-mono gap-1.5 py-1 px-2.5"
                >
                  <span>service: {activeService}</span>
                  <button
                    type="button"
                    aria-label={`Remove service filter ${activeService}`}
                    onClick={handleClearServiceFilter}
                    className="rounded-sm hover:bg-muted-foreground/20 p-0.5 transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              </div>
            )}

            {/* Suggestions */}
            {recentTracesQuery.data?.rows && recentTracesQuery.data.rows.length > 0 ? (
              <div className="w-full space-y-2 text-left pt-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  {activeService ? `Recent Traces for ${activeService}` : "Recent Active Traces"}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {recentTracesQuery.data.rows.map((r, i) => {
                    const tid = String(r.trace_id || "");
                    const svc = String(r.service || "service");
                    const dur = Number(r.max_duration_ms || 0);

                    return (
                      <div
                        key={i}
                        onClick={() => handleSelectTraceSuggestion(tid)}
                        className="p-2.5 rounded-lg border border-border bg-card hover:bg-accent/40 cursor-pointer transition-colors space-y-1 group"
                      >
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="font-semibold text-primary truncate max-w-[130px]">
                            {tid.substring(0, 14)}…
                          </span>
                          <Badge variant="outline" className="text-[10px] text-emerald-400">
                            {dur}ms
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                          <span>{svc}</span>
                          <ArrowRight className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : activeService && !recentTracesQuery.isLoading ? (
              <p className="text-xs text-muted-foreground">
                No recent traces found for service <code className="font-mono text-foreground">{activeService}</code>.
              </p>
            ) : null}
          </div>
        ) : traceQuery.isLoading ? (
          <div className="h-full flex flex-col items-center justify-center space-y-3">
            <RefreshCw className="h-8 w-8 animate-spin text-primary" />
            <span className="text-xs text-muted-foreground font-mono">
              Reconstructing trace waterfall...
            </span>
          </div>
        ) : traceQuery.isError ? (
          <div className="h-full flex flex-col items-center justify-center space-y-3 text-destructive p-6">
            <AlertTriangle className="h-10 w-10" />
            <p className="text-sm font-semibold">Failed to fetch trace events</p>
            <p className="text-xs font-mono text-muted-foreground">
              {traceQuery.error.message}
            </p>
          </div>
        ) : !events || events.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center space-y-2 text-center p-6">
            <GitBranch className="h-10 w-10 text-muted-foreground/40" />
            <h3 className="text-sm font-semibold">No spans found for trace ID</h3>
            <code className="text-xs text-muted-foreground font-mono">{activeTraceId}</code>
          </div>
        ) : (
          /* Split-Pane Workspace: Waterfall + Docked Right Inspector (Desktop) */
          <div
            ref={splitContainerRef}
            data-testid="traces-split-pane"
            className="flex h-full min-h-0 overflow-hidden"
          >
            <div className="flex-1 min-w-0 h-full">
              <TraceWaterfall
                key={activeTraceId}
                traceTree={traceTree}
                selectedSpanId={selectedSpanForTrace?.id}
                onSelectSpan={handleSelectSpan}
                onVisibleSpansChange={setVisibleSpans}
                actionsRef={waterfallActionsRef}
              />
            </div>

            {isDesktop && isInspectorVisible && (
              <>
                {/* Vertical Draggable Pane Divider */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize waterfall and inspector panes"
                  aria-valuenow={Math.round(inspectorWidthPercent)}
                  aria-valuemin={MIN_INSPECTOR_WIDTH}
                  aria-valuemax={MAX_INSPECTOR_WIDTH}
                  onMouseDown={handlePaneDividerMouseDown}
                  title="Drag to resize panes"
                  className="w-2 mx-1 cursor-col-resize flex items-center justify-center hover:bg-primary/20 rounded transition-colors shrink-0"
                >
                  <div className="w-0.5 h-10 bg-border rounded-full" />
                </div>

                {/* Docked Right Inspector Pane */}
                <div
                  data-testid="docked-inspector-pane"
                  className="h-full min-w-[320px] shrink-0"
                  style={{ width: `${inspectorWidthPercent}%` }}
                >
                  <SpanDetailPanel
                    span={selectedSpanForTrace}
                    open={isInspectorVisible}
                    onOpenChange={setInspectorOpen}
                    onReconstructCortex={handleReconstructCortex}
                    mode="docked"
                    onPreviousSpan={handlePreviousSpan}
                    onNextSpan={handleNextSpan}
                    hasPreviousSpan={hasPreviousSpan}
                    hasNextSpan={hasNextSpan}
                    spanPositionLabel={spanPositionLabel}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Narrow-Viewport Dismissible Drawer Fallback */}
      {!isDesktop && (
        <SpanDetailPanel
          span={selectedSpanForTrace}
          open={isInspectorVisible}
          onOpenChange={setInspectorOpen}
          onReconstructCortex={handleReconstructCortex}
          mode="drawer"
          onPreviousSpan={handlePreviousSpan}
          onNextSpan={handleNextSpan}
          hasPreviousSpan={hasPreviousSpan}
          hasNextSpan={hasNextSpan}
          spanPositionLabel={spanPositionLabel}
        />
      )}
    </div>
  );
}
