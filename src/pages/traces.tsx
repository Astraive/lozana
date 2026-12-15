import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useTraceEvents, useQueryEvents } from "@/lib/hooks";
import { errorMessage } from "@/lib/page-logic";
import { useDocumentTitle } from "@/lib/document-title";
import {
  buildTraceSearchQuery,
  type TraceSearchTimeRange,
  type TraceStatusFilter,
} from "@/lib/api/events";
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
import { AsyncStateCard } from "@/components/ui/async-state-card";
import {
  Search,
  GitBranch,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  AlertTriangle,
  Server,
  X,
} from "lucide-react";

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";
const DEFAULT_INSPECTOR_WIDTH = 38;
const MIN_INSPECTOR_WIDTH = 26;
const MAX_INSPECTOR_WIDTH = 55;
const EMPTY_PARAMS: Record<string, { type?: string; value: unknown }> = {};

const TIME_RANGE_OPTIONS: { value: TraceSearchTimeRange; label: string }[] = [
  { value: "15m", label: "Last 15m" },
  { value: "1h", label: "Last 1h" },
  { value: "6h", label: "Last 6h" },
  { value: "24h", label: "Last 24h" },
  { value: "7d", label: "Last 7d" },
];

function parseMinDurationInput(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/ms$/i, "").trim();
  if (!cleaned) return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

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
  const urlService = searchParams.get("service")?.trim() ?? "";
  const urlSpanId = searchParams.get("span_id")?.trim() ?? "";

  // Structured trace filter state
  const [serviceFilter, setServiceFilter] = useState(urlService);
  const [operationFilter, setOperationFilter] = useState("");
  const [errorsOnlyFilter, setErrorsOnlyFilter] = useState(false);
  const [statusClassFilter, setStatusClassFilter] = useState<TraceStatusFilter>("all");
  const [minDurationInput, setMinDurationInput] = useState("");
  const [timeRangeFilter, setTimeRangeFilter] = useState<TraceSearchTimeRange>("1h");
  const [traceIdFilterInput, setTraceIdFilterInput] = useState("");

  // Split-pane & visible-span state for docked inspector and keyboard stepping
  const [visibleSpans, setVisibleSpans] = useState<TraceSpan[] | null>(null);
  const [inspectorWidthPercent, setInspectorWidthPercent] = useState(DEFAULT_INSPECTOR_WIDTH);
  const [previousTraceId, setPreviousTraceId] = useState(activeTraceId);
  if (previousTraceId !== activeTraceId) {
    setPreviousTraceId(activeTraceId);
    setVisibleSpans(null);
  }

  // Sync service filter when URL ?service= changes externally (e.g. from ServiceTopologyGraph)
  const [previousUrlService, setPreviousUrlService] = useState(urlService);
  if (previousUrlService !== urlService) {
    setPreviousUrlService(urlService);
    setServiceFilter(urlService);
  }

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const waterfallActionsRef = useRef<TraceWaterfallActions | null>(null);

  // TanStack query for active trace events
  const traceQuery = useTraceEvents(activeTraceId);

  const parsedMinDurationMs = parseMinDurationInput(minDurationInput);

  const traceSearchLql = useMemo(
    () =>
      buildTraceSearchQuery({
        service: serviceFilter || undefined,
        operation: operationFilter || undefined,
        errorsOnly: errorsOnlyFilter,
        statusClass: statusClassFilter,
        minDurationMs: parsedMinDurationMs,
        timeRange: timeRangeFilter,
        limit: 25,
      }),
    [
      serviceFilter,
      operationFilter,
      errorsOnlyFilter,
      statusClassFilter,
      parsedMinDurationMs,
      timeRangeFilter,
    ]
  );

  // Structured LQL trace search query (runs when browsing/searching traces)
  const traceSearchQuery = useQueryEvents(traceSearchLql, EMPTY_PARAMS, 25, !activeTraceId);

  // Distinct services for the filter dropdown
  const distinctServicesQuery = useQueryEvents(
    "from events | distinct service | take 100",
    EMPTY_PARAMS,
    100,
    true
  );

  const serviceOptions = useMemo(() => {
    const set = new Set<string>();
    const rows = distinctServicesQuery.data?.rows ?? [];
    for (const row of rows) {
      const name = String(row.service || row.distinct_service || "").trim();
      if (name) set.add(name);
    }
    if (serviceFilter) set.add(serviceFilter);
    return Array.from(set).sort();
  }, [distinctServicesQuery.data?.rows, serviceFilter]);

  const events = traceQuery.data?.rows;
  const traceTree = useMemo(() => buildTraceTree(events ?? []), [events]);

  // Resolve selected span from ?span_id= when traceTree loads
  const selectedSpanForTrace = useMemo(() => {
    if (!activeTraceId || !urlSpanId) return null;
    return (
      traceTree.all_spans.find(
        (span) => span.id === urlSpanId || span.span_id === urlSpanId
      ) ?? null
    );
  }, [activeTraceId, urlSpanId, traceTree.all_spans]);

  const isInspectorVisible = selectedSpanForTrace !== null;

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

  const updateUrlParams = useCallback(
    (updates: {
      trace_id?: string | null;
      service?: string | null;
      span_id?: string | null;
    }) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(updates)) {
          if (value) {
            next.set(key, value);
          } else {
            next.delete(key);
          }
        }
        return next;
      });
    },
    [setSearchParams]
  );

  const handleSearchTraceId = (traceId: string) => {
    updateUrlParams({
      trace_id: traceId || null,
      span_id: null,
      service: serviceFilter || null,
    });
  };

  const handleClearServiceFilter = () => {
    setServiceFilter("");
    updateUrlParams({ service: null });
  };

  const handleSelectTraceSuggestion = (traceId: string) => {
    handleSearchTraceId(traceId);
  };

  const handleFilterSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const directTraceId = traceIdFilterInput.trim();
    if (directTraceId) {
      handleSearchTraceId(directTraceId);
      return;
    }
    updateUrlParams({
      trace_id: null,
      span_id: null,
      service: serviceFilter || null,
    });
  };

  const handleServiceChange = (nextService: string) => {
    setServiceFilter(nextService);
    updateUrlParams({
      service: nextService || null,
    });
  };

  const handleClearFilters = () => {
    setServiceFilter("");
    setOperationFilter("");
    setErrorsOnlyFilter(false);
    setStatusClassFilter("all");
    setMinDurationInput("");
    setTimeRangeFilter("1h");
    setTraceIdFilterInput("");
    updateUrlParams({
      service: null,
      trace_id: null,
      span_id: null,
    });
  };

  const setSearchParamsRef = useRef(setSearchParams);
  useEffect(() => {
    setSearchParamsRef.current = setSearchParams;
  }, [setSearchParams]);

  const handleVisibleSpansChange = useCallback((nextSpans: TraceSpan[]) => {
    setVisibleSpans((prev) => {
      if (
        prev &&
        prev.length === nextSpans.length &&
        prev.every((span, idx) => span.id === nextSpans[idx].id)
      ) {
        return prev;
      }
      return nextSpans;
    });
  }, []);

  const handleSelectSpan = useCallback((span: TraceSpan) => {
    setSearchParamsRef.current((prev) => {
      const next = new URLSearchParams(prev);
      const traceId = prev.get("trace_id")?.trim() || span.trace_id;
      if (traceId) {
        next.set("trace_id", traceId);
      } else {
        next.delete("trace_id");
      }
      const spanId = span.span_id || span.id;
      if (spanId) {
        next.set("span_id", spanId);
      } else {
        next.delete("span_id");
      }
      return next;
    });
  }, []);

  const handleInspectorOpenChange = useCallback(
    (open: boolean) => {
      if (!open && urlSpanId) {
        updateUrlParams({ span_id: null });
      }
    },
    [urlSpanId, updateUrlParams]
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
        handleSelectSpan(nextSpan);
      }
    },
    [effectiveVisibleSpans, currentSpanIndex, handleSelectSpan]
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
          handleInspectorOpenChange(false);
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
    handleInspectorOpenChange,
    handleStepSpan,
  ]);

  const handleReconstructCortex = useCallback(
    (id: string) => {
      navigate(`/incidents?incident_id=${encodeURIComponent(id)}`);
    },
    [navigate]
  );

  const hasActiveSearchFilters = Boolean(
    serviceFilter ||
      operationFilter.trim() ||
      errorsOnlyFilter ||
      statusClassFilter !== "all" ||
      parsedMinDurationMs !== undefined ||
      timeRangeFilter !== "1h" ||
      traceIdFilterInput.trim()
  );

  const traceResults = traceSearchQuery.data?.rows ?? [];

  useDocumentTitle(
    activeTraceId ? `Trace ${activeTraceId.slice(0, 12)} - Traces` : undefined,
    "Traces",
  );

  return (
    <div className="flex flex-col h-[calc(100vh-8.75rem)] lg:h-[calc(100vh-6rem)] space-y-3 pb-2">
      {/* Header & Quick Trace ID Lookup */}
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

        {/* Quick Trace ID Search Form */}
        <TraceSearchForm
          key={activeTraceId}
          traceId={activeTraceId}
          loading={Boolean(traceQuery.isLoading)}
          onSearch={handleSearchTraceId}
        />
      </div>

      {/* Structured Trace Filter Bar */}
      <form
        onSubmit={handleFilterSubmit}
        aria-label="Trace Filters"
        className="bg-card border border-border rounded-lg px-3 py-2 flex flex-wrap items-center gap-2"
      >
        {/* Service Dropdown */}
        <div className="flex items-center gap-1.5">
          <label
            htmlFor="trace-filter-service"
            className="text-[11px] font-medium text-muted-foreground"
          >
            Service
          </label>
          <select
            id="trace-filter-service"
            aria-label="Service"
            value={serviceFilter}
            onChange={(event) => handleServiceChange(event.target.value)}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">All Services</option>
            {serviceOptions.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>
        </div>

        {/* Operation / Route Input */}
        <Input
          value={operationFilter}
          onChange={(event) => setOperationFilter(event.target.value)}
          placeholder="Operation or route..."
          aria-label="Operation or route"
          className="h-7 w-40 text-xs font-mono"
        />

        {/* Errors Only Toggle */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={errorsOnlyFilter}
          onClick={() => setErrorsOnlyFilter((prev) => !prev)}
          className={`h-7 text-xs gap-1.5 ${
            errorsOnlyFilter
              ? "border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              : ""
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              errorsOnlyFilter ? "bg-rose-400" : "bg-muted-foreground/60"
            }`}
          />
          Errors Only
        </Button>

        {/* Status Class Dropdown */}
        <select
          aria-label="Status class"
          value={statusClassFilter}
          onChange={(event) =>
            setStatusClassFilter(event.target.value as TraceStatusFilter)
          }
          className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        >
          <option value="all">All Status</option>
          <option value="error">Errors</option>
          <option value="4xx">4xx</option>
          <option value="5xx">5xx</option>
        </select>

        {/* Min Duration */}
        <div className="flex items-center gap-1.5">
          <label
            htmlFor="trace-filter-min-duration"
            className="text-[11px] font-medium text-muted-foreground"
          >
            Min Duration
          </label>
          <Input
            id="trace-filter-min-duration"
            value={minDurationInput}
            onChange={(event) => setMinDurationInput(event.target.value)}
            placeholder="e.g. 200ms"
            aria-label="Min Duration"
            className="h-7 w-24 text-xs font-mono"
          />
        </div>

        {/* Time Range */}
        <div className="flex items-center gap-1.5">
          <label
            htmlFor="trace-filter-range"
            className="text-[11px] font-medium text-muted-foreground"
          >
            Range
          </label>
          <select
            id="trace-filter-range"
            aria-label="Time range"
            value={timeRangeFilter}
            onChange={(event) =>
              setTimeRangeFilter(event.target.value as TraceSearchTimeRange)
            }
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            {TIME_RANGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Direct Trace ID Filter */}
        <Input
          value={traceIdFilterInput}
          onChange={(event) => setTraceIdFilterInput(event.target.value)}
          placeholder="Filter by Trace ID..."
          aria-label="Filter by Trace ID"
          className="h-7 flex-1 min-w-[140px] text-xs font-mono"
        />

        <Button type="submit" size="sm" className="h-7 text-xs px-3">
          Search
        </Button>

        {hasActiveSearchFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClearFilters}
            className="h-7 text-xs px-2 gap-1"
          >
            <X className="h-3 w-3" />
            Reset
          </Button>
        )}

        {activeTraceId && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => updateUrlParams({ trace_id: null, span_id: null })}
            className="h-7 text-xs gap-1"
          >
            <ArrowLeft className="h-3 w-3" />
            All Traces
          </Button>
        )}
      </form>

      {/* Main Workspace */}
      <div className="flex-1 overflow-hidden min-h-0">
        {!activeTraceId ? (
          /* Trace Discovery & Search Results */
          <div className="h-full overflow-y-auto p-2">
            {/* Active Service Filter Badge */}
            {serviceFilter && (
              <div className="max-w-4xl mx-auto flex items-center gap-2 pb-2">
                <Badge
                  variant="secondary"
                  className="text-xs font-mono gap-1.5 py-1 px-2.5"
                >
                  <Server className="h-3 w-3 text-primary" />
                  <span>service: {serviceFilter}</span>
                  <button
                    type="button"
                    aria-label="Clear service filter"
                    onClick={handleClearServiceFilter}
                    className="rounded-sm hover:bg-muted-foreground/20 p-0.5 transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              </div>
            )}

            {traceSearchQuery.isLoading ? (
              <div className="h-full flex flex-col items-center justify-center space-y-3">
                <RefreshCw className="h-7 w-7 animate-spin text-primary" />
                <span className="text-xs text-muted-foreground font-mono">
                  {serviceFilter
                    ? `Loading recent traces for ${serviceFilter}…`
                    : "Searching traces..."}
                </span>
              </div>
            ) : traceSearchQuery.isError ? (
              <div
                role="alert"
                className="h-full flex flex-col items-center justify-center space-y-3 text-destructive p-6"
              >
                <AlertTriangle className="h-10 w-10" />
                <p className="text-sm font-semibold">Failed to search traces</p>
                <p className="text-xs font-mono text-muted-foreground">
                  {errorMessage(traceSearchQuery.error, "Unexpected error while querying traces")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => traceSearchQuery.refetch?.()}
                  className="h-8 text-xs gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </div>
            ) : traceResults.length > 0 ? (
              <div className="max-w-4xl mx-auto space-y-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    {serviceFilter
                      ? `Matching Traces for ${serviceFilter}`
                      : hasActiveSearchFilters
                      ? "Matching Traces"
                      : "Recent Active Traces"}
                  </span>
                  <Badge variant="secondary" className="text-[10px] font-mono">
                    {traceResults.length} {traceResults.length === 1 ? "trace" : "traces"}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {traceResults.map((r, i) => {
                    const tid = String(r.trace_id || "");
                    const svc = String(r.service || "service");
                    const dur = Number(r.max_duration_ms || 0);
                    const count = Number(r.event_count || 0);

                    return (
                      <button
                        key={`${tid}-${svc}-${i}`}
                        type="button"
                        onClick={() => handleSelectTraceSuggestion(tid)}
                        className="w-full text-left p-3 rounded-lg border border-border bg-card hover:bg-accent/40 cursor-pointer transition-colors space-y-1.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-mono">
                          <span
                            className="font-semibold text-primary truncate max-w-[150px]"
                            title={tid}
                          >
                            {tid.substring(0, 14)}…
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              dur >= 500
                                ? "text-amber-400 border-amber-500/40"
                                : "text-emerald-400 border-emerald-500/30"
                            }`}
                          >
                            {dur}ms
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono truncate">{svc}</span>
                            {count > 0 && (
                              <span className="text-[10px] text-muted-foreground/80">
                                • {count} spans
                              </span>
                            )}
                          </div>
                          <ArrowRight className="h-3 w-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity flex-shrink-0" aria-hidden="true" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center space-y-4 max-w-xl mx-auto text-center p-6">
                <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                  <GitBranch className="h-7 w-7" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-bold">
                    {hasActiveSearchFilters
                      ? "No matching traces found"
                      : "Inspect Distributed Traces"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {serviceFilter ? (
                      <>
                        No recent traces found for service{" "}
                        <code className="font-mono text-foreground">{serviceFilter}</code>.
                      </>
                    ) : hasActiveSearchFilters ? (
                      "Try widening your time window, lowering the duration threshold, or clearing active filters."
                    ) : (
                      "Filter by service, operation, status, or duration above, or enter a trace_id to reconstruct the span waterfall."
                    )}
                  </p>
                </div>
                {hasActiveSearchFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearFilters}
                    className="h-8 text-xs"
                  >
                    Clear Filters
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : traceQuery.isLoading ? (
          <AsyncStateCard
            variant="inline"
            state="loading"
            icon={<RefreshCw className="h-8 w-8 animate-spin text-primary" />}
            title="Reconstructing trace waterfall..."
            className="h-full"
            titleClassName="text-xs font-mono"
          />
        ) : traceQuery.isError ? (
          <AsyncStateCard
            variant="inline"
            state="error"
            icon={<AlertTriangle className="h-10 w-10 text-destructive" />}
            title="Failed to fetch trace events"
            description={traceQuery.error?.message || "Unexpected error while loading trace"}
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => traceQuery.refetch?.()}
                className="h-8 text-xs gap-1.5"
              >
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                Retry
              </Button>
            }
            className="h-full p-6 text-destructive"
            titleClassName="text-destructive"
            descriptionClassName="font-mono"
          />
        ) : !events || events.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center space-y-2 text-center p-6">
            <GitBranch className="h-10 w-10 text-muted-foreground/40" />
            <h2 className="text-sm font-semibold">No spans found for trace ID</h2>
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
                onVisibleSpansChange={handleVisibleSpansChange}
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
                    onOpenChange={handleInspectorOpenChange}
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
          onOpenChange={handleInspectorOpenChange}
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
