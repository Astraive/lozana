import { useState } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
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
  LayoutGrid,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";
import type { DiffToggleAction } from "@/lib/explore-state";
import { getServiceName, normalizeLozaEvent } from "@/lib/events/normalize";
import { writeTextWithFeedback } from "@/lib/clipboard";
import { isLqlIdentifier } from "@/lib/lql/query-contract";

interface EventDetailDrawerProps {
  event: LozaEvent | Record<string, unknown> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onViewTrace?: (traceId: string) => void;
  onReconstructCortex?: (incidentOrTraceId: string) => void;
  onAddToDiff?: (event: LozaEvent | Record<string, unknown>) => DiffToggleAction | void;
  isSelectedForDiff?: boolean;
  onAddFilter?: (field: string, operator: "=" | "!=", value: string) => void;
  onGroupBy?: (field: string) => void;
}

const CANONICAL_EVENT_KEYS = new Set([
  "event_id",
  "timestamp",
  "received_at",
  "service",
  "version",
  "environment",
  "release",
  "deployment_id",
  "region",
  "host",
  "event",
  "kind",
  "level",
  "outcome",
  "event_state",
  "message",
  "error_code",
  "error_type",
  "error_message",
  "error_stack",
  "duration_ms",
  "started_at",
  "finished_at",
  "request_id",
  "trace_id",
  "span_id",
  "parent_span_id",
  "incident_id",
  "method",
  "path",
  "route",
  "status_code",
  "user_agent",
  "http_status",
  "sdk_name",
  "sdk_version",
  "schema_version",
  "event_version",
  "attrs",
  "process",
  "processes",
  "checkpoints",
  "user",
  "tenant",
  "workspace",
  "organization",
  "pii",
  "http",
  "deployment",
  "source",
  "sdk",
  "error",
  "errors",
  "groups",
  "timers",
  "links",
  "collector",
  "sampling",
  "redaction",
  "trace_flags",
  "partial",
  "partial_reason",
  "delivery_attempts",
  "event_name",
  "http_method",
  "http_path",
  "resource",
]);

const QUERY_ROW_TITLE_KEYS = [
  "route",
  "service",
  "trace_id",
  "bin",
  "bin_timestamp",
  "status_code",
  "error_type",
] as const;

function hasNonEmptyValue(val: unknown): boolean {
  return val !== undefined && val !== null && String(val).trim() !== "";
}

function formatFieldValue(val: unknown): string {
  if (val === undefined || val === null) return "";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function getQueryRowTitle(row: Record<string, unknown>): string {
  for (const key of QUERY_ROW_TITLE_KEYS) {
    if (hasNonEmptyValue(row[key])) {
      return String(row[key]);
    }
  }
  for (const [key, val] of Object.entries(row)) {
    if (key === "attrs" || key === "process" || key === "checkpoints") continue;
    if (val !== undefined && val !== null && typeof val !== "object" && String(val).trim() !== "") {
      return String(val);
    }
  }
  return "Query Row";
}

export function EventDetailDrawer({
  event,
  open,
  onOpenChange,
  onViewTrace,
  onReconstructCortex,
  onAddToDiff,
  isSelectedForDiff = false,
  onAddFilter,
  onGroupBy,
}: EventDetailDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [attrSearch, setAttrSearch] = useState("");
  const [activeTab, setActiveTab] = useState<string>("overview");

  if (!event) return null;

  const record = event as Record<string, unknown>;
  const normalized = normalizeLozaEvent(event);
  const eventId = normalized.event_id;
  const traceId = normalized.trace_id || "";
  const incidentId = normalized.incident_id || "";
  const service = getServiceName(normalized.service, "");
  const level = normalized.level ? normalized.level.toLowerCase() : "";
  const timestamp = normalized.timestamp;
  const durationMs = normalized.duration_ms;
  const eventName = normalized.event;
  const statusCode = normalized.status_code ?? normalized.http?.status_code;
  const environment = normalized.deployment?.environment ?? normalized.environment ?? "";
  const region = normalized.deployment?.region;
  const host = normalized.http?.host;
  const httpRoute = normalized.route ?? normalized.http?.route ?? normalized.path ?? normalized.http?.path ?? "";
  const httpMethod = normalized.method ?? normalized.http?.method ?? "";
  const eventError = normalized.error;

  const isCanonicalEvent = Boolean(eventId || eventName);
  const cortexTargetId = incidentId || traceId || eventId;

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

  const attrs = (normalized.attrs && typeof normalized.attrs === "object" ? normalized.attrs : {}) as Record<
    string,
    unknown
  >;

  const filteredAttrs = Object.entries(attrs).filter(
    ([k, v]) =>
      k.toLowerCase().includes(attrSearch.toLowerCase()) ||
      String(v).toLowerCase().includes(attrSearch.toLowerCase())
  );

  const checkpoints = Array.isArray(normalized.checkpoints) ? normalized.checkpoints : [];
  const processSteps = Array.isArray(normalized.processes) ? normalized.processes : [];
  const hasError = Boolean(
    eventError?.type || eventError?.code || eventError?.message || eventError?.stack
  );
  const hasAttrs = Object.keys(attrs).length > 0;
  const hasLifecycle = checkpoints.length + processSteps.length > 0;

  const showAttrsTab = isCanonicalEvent || hasAttrs;
  const showLifecycleTab = isCanonicalEvent || hasLifecycle;
  const showErrorTab = isCanonicalEvent || hasError;

  const availableTabs = [
    "overview",
    ...(showAttrsTab ? ["attributes"] : []),
    ...(showLifecycleTab ? ["lifecycle"] : []),
    ...(showErrorTab ? ["errors"] : []),
    "raw",
  ];
  const effectiveTab = availableTabs.includes(activeTab) ? activeTab : "overview";

  const computedFields = Object.entries(record).filter(
    ([key, val]) => !CANONICAL_EVENT_KEYS.has(key) && val !== undefined && val !== null
  );

  const queryRowFields = Object.entries(record).filter(([key, val]) => {
    if (val === undefined || val === null) return false;
    if (key === "attrs" && hasAttrs) return false;
    if ((key === "checkpoints" || key === "process" || key === "processes") && hasLifecycle) return false;
    return true;
  });

  const renderFieldCard = (key: string, val: unknown) => {
    const formatted = formatFieldValue(val);
    const isSlowDuration =
      typeof val === "number" && (key === "duration_ms" || key.endsWith("_duration_ms"));
    const valueClass = isSlowDuration
      ? val >= 1000
        ? "text-red-400 font-semibold"
        : val >= 300
        ? "text-amber-300"
        : "text-foreground"
      : "text-foreground";

    return (
      <div
        key={key}
        className="bg-card border border-border/70 p-3 rounded-lg space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-muted-foreground truncate" title={key}>
            {key}
          </span>
          <button
            type="button"
            onClick={() => handleCopy(formatted, `field:${key}`)}
            title={`Copy ${key}`}
            aria-label={`Copy ${key}`}
            className="text-muted-foreground hover:text-foreground p-0.5 shrink-0"
          >
            {copiedKey === `field:${key}` ? (
              <Check className="h-3 w-3 text-emerald-500" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
        </div>
        <div className={`font-mono text-xs break-all ${valueClass}`} title={formatted}>
          {formatted || "—"}
        </div>
      </div>
    );
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-2xl overflow-y-auto p-0 flex flex-col">
        {/* Top Header Banner */}
        <div className="p-6 pr-12 border-b border-border bg-card/80 sticky top-0 z-20 backdrop-blur">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                {isCanonicalEvent ? (
                  <>
                    {level && (
                      <Badge
                        variant="outline"
                        className={`text-xs font-mono uppercase px-2 py-0.5 ${
                          level === "error" || level === "fatal"
                            ? "bg-red-500/15 text-red-400 border-red-500/30"
                            : level === "warn"
                            ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                            : "bg-blue-500/15 text-blue-400 border-blue-500/30"
                        }`}
                      >
                        {level}
                      </Badge>
                    )}
                    {service && (
                      <Badge variant="secondary" className="font-mono text-xs">
                        {service}
                      </Badge>
                    )}
                    {durationMs !== undefined && (
                      <Badge variant="outline" className="font-mono text-xs text-emerald-400 border-emerald-500/30">
                        {durationMs.toFixed(1)}ms
                      </Badge>
                    )}
                    {Boolean(statusCode) && (
                      <Badge variant="outline" className="font-mono text-xs">
                        HTTP {String(statusCode)}
                      </Badge>
                    )}
                  </>
                ) : (
                  <Badge
                    variant="secondary"
                    className="text-xs font-medium bg-muted/80 text-muted-foreground border border-border"
                  >
                    Query Row
                  </Badge>
                )}
              </div>

              <SheetTitle className="text-base font-bold text-foreground font-mono truncate max-w-md pt-1 normal-case tracking-normal">
                {isCanonicalEvent ? eventName || eventId : getQueryRowTitle(record)}
              </SheetTitle>
              {timestamp && (
                <p className="text-xs text-muted-foreground font-mono flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {timestamp}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleCopy(JSON.stringify(event, null, 2), "json")}
                className="h-8 text-xs gap-1"
              >
                {copiedKey === "json" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                JSON
              </Button>
            </div>
          </div>

          {/* Quick Action Navigation Bar */}
          {(Boolean(traceId && onViewTrace) ||
            Boolean(cortexTargetId && onReconstructCortex) ||
            Boolean(onAddToDiff)) && (
            <div className="flex items-center gap-2 pt-4 flex-wrap">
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

              {cortexTargetId && onReconstructCortex && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onReconstructCortex(cortexTargetId);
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
                    const action = onAddToDiff(event);
                    if (action === "removed") {
                      toast.info("Removed from comparison diff");
                    } else {
                      toast.success("Added to comparison diff");
                    }
                  }}
                  className="h-7 text-xs gap-1.5"
                >
                  <Split className="h-3.5 w-3.5" />
                  {isSelectedForDiff ? "Remove from Diff" : "Compare Diff"}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Tabbed Content Body */}
        <div className="p-6 flex-1">
          <Tabs value={effectiveTab} onValueChange={setActiveTab} className="w-full space-y-4">
            <TabsList
              className={`w-full bg-muted/60 ${
                availableTabs.length === 5
                  ? "grid grid-cols-5"
                  : availableTabs.length === 4
                  ? "grid grid-cols-4"
                  : availableTabs.length === 3
                  ? "grid grid-cols-3"
                  : "grid grid-cols-2"
              }`}
            >
              <TabsTrigger value="overview" className="text-xs">Overview</TabsTrigger>
              {showAttrsTab && (
                <TabsTrigger value="attributes" className="text-xs">
                  Attrs ({Object.keys(attrs).length})
                </TabsTrigger>
              )}
              {showLifecycleTab && (
                <TabsTrigger value="lifecycle" className="text-xs">
                  Lifecycle ({checkpoints.length + processSteps.length})
                </TabsTrigger>
              )}
              {showErrorTab && (
                <TabsTrigger value="errors" className="text-xs" disabled={!hasError}>
                  Error {hasError && "(!)"}
                </TabsTrigger>
              )}
              <TabsTrigger value="raw" className="text-xs">Raw JSON</TabsTrigger>
            </TabsList>

            {/* TAB 1: OVERVIEW */}
            <TabsContent value="overview" className="space-y-4 pt-1">
              {isCanonicalEvent ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { label: "Event ID", field: "event_id", val: eventId },
                      { label: "Trace ID", field: "trace_id", val: traceId },
                      { label: "Span ID", field: "span_id", val: normalized.span_id ? String(normalized.span_id) : "" },
                      { label: "Incident ID", field: "incident_id", val: incidentId },
                      { label: "Environment", field: "environment", val: environment },
                      { label: "Release", field: "release", val: String(normalized.release || "") },
                      { label: "Region", field: "region", val: region || "" },
                      { label: "Host", field: "host", val: host || "" },
                      { label: "Outcome", field: "outcome", val: String(normalized.outcome ?? record.outcome ?? "") },
                      { label: "State", field: "event_state", val: String(normalized.event_state ?? record.event_state ?? "") },
                      {
                        label: "HTTP Route",
                        field: normalized.route || normalized.http?.route ? "route" : "path",
                        val: httpRoute,
                      },
                      { label: "HTTP Method", field: "method", val: httpMethod },
                    ].map(({ label, field, val }) => {
                      const canFilter = Boolean(val) && isLqlIdentifier(field);
                      return (
                        <div key={label} className="bg-card border border-border/70 p-2.5 rounded-lg space-y-1">
                          <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                            {label}
                          </span>
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-xs truncate" title={val || "—"}>
                              {val || "—"}
                            </span>
                            {val && (
                              <div className="flex items-center gap-0.5 shrink-0">
                                {canFilter && onAddFilter && (
                                  <>
                                    <button
                                      type="button"
                                      title={`Include ${field} = ${val}`}
                                      aria-label={`Include ${field} = ${val}`}
                                      onClick={() => onAddFilter(field, "=", val)}
                                      className="h-5 w-5 rounded bg-primary/15 hover:bg-primary text-primary hover:text-primary-foreground flex items-center justify-center transition-colors"
                                    >
                                      <Plus className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title={`Exclude ${field} != ${val}`}
                                      aria-label={`Exclude ${field} != ${val}`}
                                      onClick={() => onAddFilter(field, "!=", val)}
                                      className="h-5 w-5 rounded bg-destructive/15 hover:bg-destructive text-destructive hover:text-destructive-foreground flex items-center justify-center transition-colors"
                                    >
                                      <Minus className="h-3 w-3" />
                                    </button>
                                  </>
                                )}
                                {canFilter && onGroupBy && (
                                  <button
                                    type="button"
                                    title={`Group by ${field}`}
                                    aria-label={`Group by ${field}`}
                                    onClick={() => onGroupBy(field)}
                                    className="h-5 w-5 rounded text-muted-foreground hover:text-primary hover:bg-muted flex items-center justify-center transition-colors"
                                  >
                                    <LayoutGrid className="h-3 w-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title={`Copy ${label}`}
                                  aria-label={`Copy ${label}`}
                                  onClick={() => handleCopy(val, label)}
                                  className="h-5 w-5 rounded text-muted-foreground hover:text-foreground hover:bg-muted flex items-center justify-center transition-colors"
                                >
                                  {copiedKey === label ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {Boolean(normalized.message) && (
                    <div className="bg-card border border-border/70 p-3 rounded-lg space-y-1">
                      <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                        Message
                      </span>
                      <p className="text-xs font-mono text-foreground whitespace-pre-wrap">
                        {String(normalized.message)}
                      </p>
                    </div>
                  )}

                  {computedFields.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Computed Fields
                      </h4>
                      <div className="grid grid-cols-2 gap-3">
                        {computedFields.map(([key, val]) => renderFieldCard(key, val))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {queryRowFields.map(([key, val]) => renderFieldCard(key, val))}
                </div>
              )}
            </TabsContent>

            {/* TAB 2: ATTRIBUTES */}
            {showAttrsTab && (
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
                      const attrField = `attrs.${k}`;
                      const isScalar =
                        v !== null && v !== undefined && typeof v !== "object" && String(v) !== "";
                      const strValue = typeof v === "object" ? JSON.stringify(v) : String(v);
                      const canFilter = isScalar && isLqlIdentifier(attrField);

                      return (
                        <div
                          key={k}
                          className="flex items-center justify-between p-2 rounded-md bg-card border border-border/60 text-xs hover:bg-accent/40 transition-colors"
                        >
                          <div className="flex items-center gap-2 overflow-hidden mr-2">
                            <span className="font-mono font-semibold text-primary truncate max-w-[160px]">
                              {k}
                            </span>
                            <Badge variant="secondary" className="text-[9px] h-3.5 px-1 font-mono">
                              {typeof v}
                            </Badge>
                          </div>

                          <div className="flex items-center gap-1.5 overflow-hidden">
                            <span className="font-mono text-muted-foreground truncate max-w-[180px]" title={strValue}>
                              {strValue}
                            </span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {canFilter && onAddFilter && (
                                <>
                                  <button
                                    type="button"
                                    title={`Include ${attrField} = ${strValue}`}
                                    aria-label={`Include ${attrField} = ${strValue}`}
                                    onClick={() => onAddFilter(attrField, "=", strValue)}
                                    className="h-5 w-5 rounded bg-primary/15 hover:bg-primary text-primary hover:text-primary-foreground flex items-center justify-center transition-colors"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title={`Exclude ${attrField} != ${strValue}`}
                                    aria-label={`Exclude ${attrField} != ${strValue}`}
                                    onClick={() => onAddFilter(attrField, "!=", strValue)}
                                    className="h-5 w-5 rounded bg-destructive/15 hover:bg-destructive text-destructive hover:text-destructive-foreground flex items-center justify-center transition-colors"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                </>
                              )}
                              {canFilter && onGroupBy && (
                                <button
                                  type="button"
                                  title={`Group by ${attrField}`}
                                  aria-label={`Group by ${attrField}`}
                                  onClick={() => onGroupBy(attrField)}
                                  className="h-5 w-5 rounded text-muted-foreground hover:text-primary hover:bg-muted flex items-center justify-center transition-colors"
                                >
                                  <LayoutGrid className="h-3 w-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                title={`Copy ${k}`}
                                aria-label={`Copy ${k}`}
                                onClick={() => handleCopy(strValue, k)}
                                className="h-5 w-5 rounded text-muted-foreground hover:text-foreground hover:bg-muted flex items-center justify-center transition-colors"
                              >
                                {copiedKey === k ? (
                                  <Check className="h-3 w-3 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </TabsContent>
            )}

            {/* TAB 3: LIFECYCLE MILESTONES */}
            {showLifecycleTab && (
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
                              {String(step.outcome ?? step.status ?? step.status_code ?? "ok")}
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
            )}

            {/* TAB 4: ERROR & STACK */}
            {showErrorTab && (
              <TabsContent value="errors" className="space-y-3 pt-1">
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 space-y-2">
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertTriangle className="h-4 w-4" />
                    <span className="font-mono font-bold text-xs">
                      {String(eventError?.type || "Error")} ({String(eventError?.code || "UNKNOWN")})
                    </span>
                  </div>
                  <p className="text-xs text-foreground font-mono">
                    {String(eventError?.message || normalized.message || "No error message provided")}
                  </p>
                </div>

                {Boolean(eventError?.stack) && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Stack Trace
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopy(String(eventError?.stack), "stack")}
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
                      {String(eventError?.stack)}
                    </pre>
                  </div>
                )}
              </TabsContent>
            )}

            {/* TAB 5: RAW JSON */}
            <TabsContent value="raw" className="pt-1">
              <pre className="p-4 rounded-lg bg-muted/60 text-xs font-mono text-foreground border border-border overflow-x-auto max-h-[450px] leading-relaxed">
                {JSON.stringify(event, null, 2)}
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
