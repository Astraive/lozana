import { useState, useEffect } from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Copy,
  Check,
  GitBranch,
  BrainCircuit,
  Split,
  AlertTriangle,
  Clock,
  ListTree,
  Search,
  Plus,
  Minus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";
import { writeTextWithFeedback } from "@/lib/clipboard";
import { isLqlIdentifier } from "@/lib/lql/query-contract";

interface EventDetailDrawerProps {
  event: LozaEvent | Record<string, unknown> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "sheet" | "docked";
  currentIndex?: number;
  totalCount?: number;
  onPrevious?: () => void;
  onNext?: () => void;
  onFilterByField?: (field: string, operator: "=" | "!=", value: string) => void;
  onViewTrace?: (traceId: string) => void;
  onReconstructCortex?: (incidentOrTraceId: string) => void;
  onAddToDiff?: (event: LozaEvent | Record<string, unknown>) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.closest(".monaco-editor")) return true;
  return false;
}

export function EventDetailDrawer({
  event,
  open,
  onOpenChange,
  mode = "sheet",
  currentIndex,
  totalCount,
  onPrevious,
  onNext,
  onFilterByField,
  onViewTrace,
  onReconstructCortex,
  onAddToDiff,
}: EventDetailDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [attrSearch, setAttrSearch] = useState("");

  const hasNavigation =
    typeof currentIndex === "number" &&
    typeof totalCount === "number" &&
    currentIndex >= 0 &&
    totalCount > 0;
  const canGoPrevious = hasNavigation && Boolean(onPrevious) && currentIndex > 0;
  const canGoNext = hasNavigation && Boolean(onNext) && currentIndex < totalCount - 1;

  useEffect(() => {
    if (!open || !event) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        if (canGoNext && onNext) {
          e.preventDefault();
          onNext();
        }
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        if (canGoPrevious && onPrevious) {
          e.preventDefault();
          onPrevious();
        }
      } else if (e.key === "Escape" && mode === "docked") {
        e.preventDefault();
        onOpenChange(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, event, mode, canGoNext, canGoPrevious, onNext, onPrevious, onOpenChange]);

  if (!event) return null;
  if (mode === "docked" && !open) return null;

  const eventId = String(event.event_id || "");
  const traceId = String(event.trace_id || "");
  const incidentId = String(event.incident_id || "");
  const service = String(event.service || "unknown");
  const level = String(event.level || "info").toLowerCase();
  const timestamp = String(event.timestamp || "");
  const durationMs = typeof event.duration_ms === "number" ? event.duration_ms : undefined;
  const eventName = String(event.event || "");

  const handleCopy = (text: string, key: string) => {
    writeTextWithFeedback(text, key, navigator.clipboard, {
      onSuccess: (copiedItemKey) => {
        setCopiedKey(copiedItemKey);
        toast.success("Copied to clipboard");
        setTimeout(() => setCopiedKey(null), 1500);
      },
      onError: () => {
        toast.error("Failed to copy to clipboard");
      },
    });
  };

  const attrs = (event.attrs && typeof event.attrs === "object" ? event.attrs : {}) as Record<
    string,
    unknown
  >;

  const filteredAttrs = Object.entries(attrs).filter(
    ([k, v]) =>
      k.toLowerCase().includes(attrSearch.toLowerCase()) ||
      String(v).toLowerCase().includes(attrSearch.toLowerCase())
  );

  const checkpoints = Array.isArray(event.checkpoints) ? event.checkpoints : [];
  const processSteps = Array.isArray(event.process) ? event.process : [];
  const hasError = Boolean(event.error_type || event.error_code || event.error_message || event.error_stack);

  const routeField = event.route ? "route" : "path";
  const routeValue = String(event.route || event.path || "");

  const overviewFields: { label: string; field: string; val: string }[] = [
    { label: "Event ID", field: "event_id", val: eventId },
    { label: "Trace ID", field: "trace_id", val: traceId },
    { label: "Span ID", field: "span_id", val: event.span_id ? String(event.span_id) : "" },
    { label: "Incident ID", field: "incident_id", val: incidentId },
    { label: "Environment", field: "environment", val: String(event.environment || "") },
    { label: "Release", field: "release", val: String(event.release || "") },
    { label: "Region", field: "region", val: String(event.region || "") },
    { label: "Host", field: "host", val: String(event.host || "") },
    { label: "Outcome", field: "outcome", val: String(event.outcome || "") },
    { label: "Event State", field: "event_state", val: String(event.event_state || "") },
    { label: "HTTP Route", field: routeField, val: routeValue },
    { label: "HTTP Method", field: "method", val: String(event.method || "") },
  ];

  const isDocked = mode === "docked";

  const renderFilterButtons = (field: string, value: string) => {
    if (!onFilterByField || !value || !isLqlIdentifier(field)) return null;
    return (
      <>
        <button
          type="button"
          title={`Include ${field} = ${value}`}
          aria-label={`Include ${field} = ${value}`}
          onClick={() => onFilterByField(field, "=", value)}
          className="h-4 w-4 rounded bg-background border border-border hover:border-emerald-500/50 hover:bg-emerald-500/15 text-emerald-400 flex items-center justify-center transition-colors shrink-0"
        >
          <Plus className="h-2.5 w-2.5" />
        </button>
        <button
          type="button"
          title={`Exclude ${field} != ${value}`}
          aria-label={`Exclude ${field} != ${value}`}
          onClick={() => onFilterByField(field, "!=", value)}
          className="h-4 w-4 rounded bg-background border border-border hover:border-rose-500/50 hover:bg-rose-500/15 text-rose-400 flex items-center justify-center transition-colors shrink-0"
        >
          <Minus className="h-2.5 w-2.5" />
        </button>
      </>
    );
  };

  const inspectorBody = (
    <>
      {/* Top Header Banner */}
      <div
        className={`${
          isDocked ? "p-3.5" : "p-6 pr-12"
        } border-b border-border bg-card/80 sticky top-0 z-20 backdrop-blur space-y-2.5 shrink-0`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge
                variant="outline"
                className={`text-[11px] font-mono uppercase px-1.5 py-0 ${
                  level === "error" || level === "fatal"
                    ? "bg-red-500/15 text-red-400 border-red-500/30"
                    : level === "warn"
                    ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                    : "bg-blue-500/15 text-blue-400 border-blue-500/30"
                }`}
              >
                {level}
              </Badge>
              <Badge variant="secondary" className="font-mono text-[11px] truncate max-w-[140px]">
                {service}
              </Badge>
              {durationMs !== undefined && (
                <Badge variant="outline" className="font-mono text-[11px] text-amber-400 border-border bg-background/60">
                  {durationMs.toFixed(durationMs < 10 ? 1 : 0)}ms
                </Badge>
              )}
              {Boolean(event.status_code) && (
                <Badge variant="outline" className="font-mono text-[11px] border-border bg-background/60">
                  HTTP {String(event.status_code)}
                </Badge>
              )}
            </div>

            <h2 className="text-sm font-bold text-foreground font-mono truncate pt-0.5" title={eventName || eventId}>
              {eventName || eventId}
            </h2>
            {timestamp && (
              <p className="text-[11px] text-muted-foreground font-mono flex items-center gap-1 truncate">
                <Clock className="h-3 w-3 shrink-0" />
                <span className="truncate">{timestamp}</span>
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {hasNavigation && (
              <div className="flex items-center bg-background border border-border rounded text-[11px] font-mono text-muted-foreground">
                <button
                  type="button"
                  onClick={onPrevious}
                  disabled={!canGoPrevious}
                  title="Previous event (K or ↑)"
                  aria-label="Previous event"
                  className="px-1.5 py-0.5 hover:text-foreground disabled:opacity-40 disabled:pointer-events-none border-r border-border transition-colors"
                >
                  &lt; Prev
                </button>
                <span className="px-2 py-0.5 text-foreground/80 tabular-nums whitespace-nowrap">
                  {currentIndex + 1} of {totalCount}
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  disabled={!canGoNext}
                  title="Next event (J or ↓)"
                  aria-label="Next event"
                  className="px-1.5 py-0.5 hover:text-foreground disabled:opacity-40 disabled:pointer-events-none border-l border-border transition-colors"
                >
                  Next &gt;
                </button>
              </div>
            )}

            {!isDocked && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleCopy(JSON.stringify(event, null, 2), "json")}
                className="h-7 text-xs gap-1"
              >
                {copiedKey === "json" ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                JSON
              </Button>
            )}

            {isDocked && (
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                title="Close Inspector"
                aria-label="Close Inspector"
                className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Action Navigation Bar */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {traceId && onViewTrace && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onViewTrace(traceId);
                onOpenChange(false);
              }}
              className="h-7 text-xs gap-1.5"
            >
              <GitBranch className="h-3.5 w-3.5 text-primary" />
              Trace Waterfall
            </Button>
          )}

          {onReconstructCortex && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onReconstructCortex(incidentId || traceId || eventId);
                onOpenChange(false);
              }}
              className="h-7 text-xs gap-1.5 text-purple-400 bg-purple-500/10 hover:bg-purple-500/20"
            >
              <BrainCircuit className="h-3.5 w-3.5" />
              Reconstruct in Cortex
            </Button>
          )}

          {onAddToDiff && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onAddToDiff(event);
                toast.success("Added to comparison diff");
              }}
              className="h-7 text-xs gap-1.5"
            >
              <Split className="h-3.5 w-3.5" />
              Compare Diff
            </Button>
          )}

          {isDocked && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleCopy(JSON.stringify(event, null, 2), "json")}
              className="h-7 text-xs gap-1"
            >
              {copiedKey === "json" ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              JSON
            </Button>
          )}
        </div>
      </div>

      {/* Tabbed Content Body */}
      <div className={`${isDocked ? "p-3.5" : "p-6"} flex-1 overflow-y-auto`}>
        <Tabs defaultValue="overview" className="w-full space-y-3">
          <TabsList className="grid grid-cols-5 w-full bg-muted/60">
            <TabsTrigger value="overview" className="text-[11px] px-1">Overview</TabsTrigger>
            <TabsTrigger value="attributes" className="text-[11px] px-1">
              Attrs ({Object.keys(attrs).length})
            </TabsTrigger>
            <TabsTrigger value="lifecycle" className="text-[11px] px-1">
              Lifecycle
            </TabsTrigger>
            <TabsTrigger value="errors" className="text-[11px] px-1" disabled={!hasError}>
              Error {hasError && "(!)"}
            </TabsTrigger>
            <TabsTrigger value="raw" className="text-[11px] px-1">Raw JSON</TabsTrigger>
          </TabsList>

          {/* TAB 1: OVERVIEW */}
          <TabsContent value="overview" className="space-y-3 pt-1">
            <div className="grid grid-cols-2 gap-2.5">
              {overviewFields.map(({ label, field, val }) => (
                <div key={label} className="bg-background/60 border border-border/70 p-2.5 rounded-lg space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider truncate">
                      {label}
                    </span>
                    {val && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        {renderFilterButtons(field, val)}
                        <button
                          type="button"
                          title={`Copy ${label}`}
                          aria-label={`Copy ${label}`}
                          onClick={() => handleCopy(val, label)}
                          className="h-4 w-4 rounded bg-background border border-border text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors"
                        >
                          {copiedKey === label ? (
                            <Check className="h-2.5 w-2.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                  <span className="font-mono text-xs truncate block text-foreground" title={val || "—"}>
                    {val || "—"}
                  </span>
                </div>
              ))}
            </div>

            {Boolean(event.message) && (
              <div className="bg-background/60 border border-border/70 p-3 rounded-lg space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                    Message
                  </span>
                  <div className="flex items-center gap-0.5">
                    {renderFilterButtons("message", String(event.message))}
                    <button
                      type="button"
                      title="Copy Message"
                      aria-label="Copy Message"
                      onClick={() => handleCopy(String(event.message), "Message")}
                      className="h-4 w-4 rounded bg-background border border-border text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors"
                    >
                      {copiedKey === "Message" ? (
                        <Check className="h-2.5 w-2.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                    </button>
                  </div>
                </div>
                <p className="text-xs font-mono text-foreground whitespace-pre-wrap break-words">
                  {String(event.message)}
                </p>
              </div>
            )}
          </TabsContent>

          {/* TAB 2: ATTRIBUTES */}
          <TabsContent value="attributes" className="space-y-3 pt-1">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={attrSearch}
                onChange={(e) => setAttrSearch(e.target.value)}
                placeholder="Search custom attributes..."
                className="pl-8 text-xs h-8"
              />
            </div>

            {filteredAttrs.length === 0 ? (
              <div className="text-center py-10 text-xs text-muted-foreground">
                No custom attributes found.
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredAttrs.map(([k, v]) => {
                  const isScalar = v !== undefined && v !== null && typeof v !== "object";
                  const displayVal = typeof v === "object" ? JSON.stringify(v) : String(v);
                  const attrField = `attrs.${k}`;
                  return (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-2 p-2 rounded-md bg-background/60 border border-border/60 text-xs hover:bg-accent/20 transition-colors"
                    >
                      <div className="flex items-center gap-1.5 overflow-hidden min-w-0">
                        <span className="font-mono font-semibold text-primary truncate" title={k}>
                          {k}
                        </span>
                        <Badge variant="secondary" className="text-[9px] h-3.5 px-1 font-mono shrink-0">
                          {typeof v}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-1 overflow-hidden shrink-0 max-w-[55%]">
                        <span className="font-mono text-muted-foreground truncate" title={displayVal}>
                          {displayVal}
                        </span>
                        {isScalar && displayVal.trim() !== "" && renderFilterButtons(attrField, displayVal)}
                        <button
                          type="button"
                          title={`Copy ${k}`}
                          aria-label={`Copy ${k}`}
                          onClick={() => handleCopy(displayVal, k)}
                          className="h-4 w-4 rounded bg-background border border-border text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors shrink-0"
                        >
                          {copiedKey === k ? (
                            <Check className="h-2.5 w-2.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* TAB 3: LIFECYCLE MILESTONES */}
          <TabsContent value="lifecycle" className="space-y-4 pt-1">
            {checkpoints.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-primary" />
                  Checkpoints Timeline
                </h4>
                <div className="space-y-2 relative before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
                  {checkpoints.map((cp, idx) => (
                    <div key={idx} className="flex items-center gap-3 pl-6 relative">
                      <div className="absolute left-1.5 h-2 w-2 rounded-full bg-primary ring-2 ring-background" />
                      <div className="flex-1 flex items-center justify-between p-2 rounded bg-card border border-border/60 text-xs">
                        <span className="font-mono font-medium">{String(cp.name)}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          +{cp.at_ms}ms
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {processSteps.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <ListTree className="h-3.5 w-3.5 text-primary" />
                  Process Steps
                </h4>
                <div className="space-y-2">
                  {processSteps.map((step, idx) => (
                    <div key={idx} className="p-2.5 rounded bg-card border border-border/60 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold">
                          Step {step.step || idx + 1}: {String(step.name)}
                        </span>
                        <Badge variant="secondary" className="text-[10px] font-mono">
                          {String(step.status)}
                        </Badge>
                      </div>
                      {step.duration_ms !== undefined && (
                        <span className="text-[11px] text-muted-foreground font-mono">
                          Duration: {step.duration_ms}ms
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {checkpoints.length === 0 && processSteps.length === 0 && (
              <div className="text-center py-10 text-xs text-muted-foreground">
                No intra-span checkpoints or process milestones recorded for this event.
              </div>
            )}
          </TabsContent>

          {/* TAB 4: ERROR & STACK */}
          <TabsContent value="errors" className="space-y-3 pt-1">
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 space-y-2">
              <div className="flex items-center gap-2 text-red-400">
                <AlertTriangle className="h-4 w-4" />
                <span className="font-mono font-bold text-xs">
                  {String(event.error_type || "Error")} ({String(event.error_code || "UNKNOWN")})
                </span>
              </div>
              <p className="text-xs text-foreground font-mono">
                {String(event.error_message || event.message || "No error message provided")}
              </p>
            </div>

            {Boolean(event.error_stack) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Stack Trace
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleCopy(String(event.error_stack), "stack")}
                    className="h-6 text-xs gap-1"
                  >
                    {copiedKey === "stack" ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy Stack
                  </Button>
                </div>
                <pre className="p-3 rounded bg-muted/70 text-[11px] font-mono overflow-x-auto text-red-300 border border-border/70 leading-relaxed">
                  {String(event.error_stack)}
                </pre>
              </div>
            )}
          </TabsContent>

          {/* TAB 5: RAW JSON */}
          <TabsContent value="raw" className="pt-1">
            <pre className="p-4 rounded-lg bg-muted/60 text-xs font-mono text-foreground border border-border overflow-x-auto max-h-[450px] leading-relaxed">
              {JSON.stringify(event, null, 2)}
            </pre>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );

  if (isDocked) {
    return (
      <aside
        aria-label="Event Inspector"
        data-testid="docked-event-inspector"
        className="w-[360px] xl:w-[400px] shrink-0 bg-card border border-border rounded-lg shadow-sm flex flex-col overflow-hidden h-full"
      >
        {inspectorBody}
      </aside>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-2xl overflow-y-auto p-0 flex flex-col">
        {inspectorBody}
      </SheetContent>
    </Sheet>
  );
}
