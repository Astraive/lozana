import { useCallback, useMemo, useState, type FormEvent } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useTraceEvents, useQueryEvents } from "@/lib/hooks";
import { buildTraceTree, type TraceSpan } from "@/lib/traces/trace-builder";
import { buildRecentTracesQuery } from "@/lib/lql/explore-links";
import { TraceWaterfall } from "@/components/traces/TraceWaterfall";
import { SpanDetailPanel } from "@/components/traces/SpanDetailPanel";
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
  Server,
  X,
} from "lucide-react";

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

  const activeTraceId = searchParams.get("trace_id")?.trim() ?? "";
  const activeService = searchParams.get("service")?.trim() ?? "";
  const [selectedSpan, setSelectedSpan] = useState<TraceSpan | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [previousTraceId, setPreviousTraceId] = useState(activeTraceId);
  if (previousTraceId !== activeTraceId) {
    setPreviousTraceId(activeTraceId);
    setSelectedSpan(null);
    setInspectorOpen(false);
  }

  const selectedSpanForTrace =
    selectedSpan?.trace_id === activeTraceId ? selectedSpan : null;

  // TanStack query for trace events
  const traceQuery = useTraceEvents(activeTraceId);

  // Fetch recent active traces for quick suggestions (filtered by service when set)
  const recentTracesQuery = useQueryEvents(
    buildRecentTracesQuery(activeService, 6),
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

  const handleSelectSpan = useCallback((span: TraceSpan) => {
    setSelectedSpan(span);
    setInspectorOpen(true);
  }, [setSelectedSpan, setInspectorOpen]);

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] space-y-3 pb-2">
      {/* Header & Search Bar */}
      <div className="flex items-center justify-between gap-4 border-b border-border pb-3">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            <GitBranch className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Trace & Waterfall Explorer</h1>
            <p className="text-xs text-muted-foreground">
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

      {/* Active Service Filter Bar */}
      {activeService && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Active filter:</span>
          <Badge
            variant="outline"
            className="gap-1.5 pl-2.5 pr-1.5 py-0.5 text-xs font-mono border-primary/40 bg-primary/10 text-foreground"
          >
            <Server className="h-3 w-3 text-primary" />
            <span>service: {activeService}</span>
            <button
              type="button"
              onClick={handleClearServiceFilter}
              aria-label="Clear service filter"
              className="ml-0.5 rounded-sm p-0.5 text-muted-foreground hover:text-foreground hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 overflow-hidden">
        {!activeTraceId ? (
          /* Empty Search State with Quick Suggestions */
          <div className="h-full flex flex-col items-center justify-center space-y-6 max-w-xl mx-auto text-center p-6">
            <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center text-primary">
              <GitBranch className="h-8 w-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-lg font-bold">
                {activeService ? `Recent Traces for ${activeService}` : "Inspect Distributed Traces"}
              </h2>
              <p className="text-xs text-muted-foreground">
                Enter a <code>trace_id</code> above to reconstruct the entire parent-child span hierarchy and visualize checkpoint milestones on the micro-Gantt waterfall.
              </p>
            </div>

            {/* Suggestions */}
            {recentTracesQuery.isLoading ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                <span>Loading recent traces…</span>
              </div>
            ) : recentTracesQuery.data?.rows && recentTracesQuery.data.rows.length > 0 ? (
              <div className="w-full space-y-2 text-left pt-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  {activeService ? `Recent Traces · ${activeService}` : "Recent Active Traces"}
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
                          <span className="font-semibold text-primary truncate max-w-[130px]">{tid.substring(0, 14)}…</span>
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
            ) : activeService ? (
              <div className="w-full rounded-lg border border-border bg-card/60 p-4 space-y-2.5">
                <p className="text-xs text-muted-foreground">
                  No recent traces found for service <code className="font-mono text-foreground">{activeService}</code>.
                </p>
                <Button variant="outline" size="sm" onClick={handleClearServiceFilter} className="h-7 text-xs gap-1.5">
                  <X className="h-3 w-3" />
                  Clear service filter
                </Button>
              </div>
            ) : null}
          </div>
        ) : traceQuery.isLoading ? (
          <div className="h-full flex flex-col items-center justify-center space-y-3">
            <RefreshCw className="h-8 w-8 animate-spin text-primary" />
            <span className="text-xs text-muted-foreground font-mono">Reconstructing trace waterfall...</span>
          </div>
        ) : traceQuery.isError ? (
          <div className="h-full flex flex-col items-center justify-center space-y-3 text-destructive p-6">
            <AlertTriangle className="h-10 w-10" />
            <p className="text-sm font-semibold">Failed to fetch trace events</p>
            <p className="text-xs font-mono text-muted-foreground">{traceQuery.error.message}</p>
          </div>
        ) : !events || events.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center space-y-2 text-center p-6">
            <GitBranch className="h-10 w-10 text-muted-foreground/40" />
            <h3 className="text-sm font-semibold">No spans found for trace ID</h3>
            <code className="text-xs text-muted-foreground font-mono">{activeTraceId}</code>
          </div>
        ) : (
          /* Render Trace Waterfall */
          <TraceWaterfall
            key={activeTraceId}
            traceTree={traceTree}
            selectedSpanId={selectedSpanForTrace?.id}
            onSelectSpan={handleSelectSpan}
          />
        )}
      </div>

      {/* Slide-over Span & Lifecycle Inspector */}
      <SpanDetailPanel
        span={selectedSpanForTrace}
        open={inspectorOpen && selectedSpanForTrace !== null}
        onOpenChange={setInspectorOpen}
        onReconstructCortex={(id) => navigate(`/incidents?incident_id=${encodeURIComponent(id)}`)}
      />
    </div>
  );
}
