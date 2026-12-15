import { useState, useMemo, useEffect, useRef, useId } from "react";
import { useNavigate } from "react-router-dom";
import { useErrorEvents } from "@/lib/hooks";
import { useAppStore } from "@/stores/app.store";
import { errorMessage, formatHealthMetric } from "@/lib/page-logic";
import { writeTextWithFeedback } from "@/lib/clipboard";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  Search,
  BrainCircuit,
  Bug,
  ArrowRight,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";
import { getServiceName, normalizeLozaEvent } from "@/lib/events/normalize";
import { buildErrorExploreQuery } from "@/lib/lql/explore-query";

interface ErrorGroup {
  fingerprint: string;
  error_type: string;
  error_code: string;
  message_pattern: string;
  service: string;
  count: number;
  first_seen: string;
  last_seen: string;
  sample_event: LozaEvent | Record<string, unknown>;
  events: (LozaEvent | Record<string, unknown>)[];
}

const EMPTY_ROWS: Record<string, unknown>[] = [];

export default function ErrorsPage() {
  const navigate = useNavigate();
  const accordionId = useId();
  const [search, setSearch] = useState("");
  const [expandedFingerprint, setExpandedFingerprint] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const isMounted = useRef(true);
  const copyRequest = useRef(0);
  const resetTimeout = useRef<number | undefined>(undefined);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      copyRequest.current += 1;
      window.clearTimeout(resetTimeout.current);
    };
  }, []);

  const timeRange = useAppStore((s) => s.timeRange);
  const errorQuery = useErrorEvents(100, timeRange);
  const rows = errorQuery.data?.rows ?? EMPTY_ROWS;
  const metricsUnavailable = errorQuery.isLoading || errorQuery.isError;

  // Group errors by fingerprint: error_type + error_code + service
  const errorGroups: ErrorGroup[] = useMemo(() => {
    const map = new Map<string, ErrorGroup>();

    for (const rawEvt of rows) {
      const evt = normalizeLozaEvent(rawEvt);
      const type = String(evt.error?.type || "UnhandledException");
      const code = String(evt.error?.code || "ERR_500");
      const service = getServiceName(evt.service, "unknown");
      const msg = String(evt.error?.message || evt.message || "An unexpected error occurred");
      const timestamp = String(evt.timestamp || new Date().toISOString());

      const fingerprint = `${service}::${type}::${code}`;

      if (!map.has(fingerprint)) {
        map.set(fingerprint, {
          fingerprint,
          error_type: type,
          error_code: code,
          message_pattern: msg,
          service,
          count: 0,
          first_seen: timestamp,
          last_seen: timestamp,
          sample_event: evt,
          events: [],
        });
      }

      const group = map.get(fingerprint)!;
      group.count++;
      group.events.push(evt);
      if (new Date(timestamp) > new Date(group.last_seen)) {
        group.last_seen = timestamp;
      }
      if (new Date(timestamp) < new Date(group.first_seen)) {
        group.first_seen = timestamp;
      }
    }

    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [rows]);

  const filteredGroups = errorGroups.filter((g) => {
    const q = search.toLowerCase();
    return (
      g.error_type.toLowerCase().includes(q) ||
      g.error_code.toLowerCase().includes(q) ||
      g.service.toLowerCase().includes(q) ||
      g.message_pattern.toLowerCase().includes(q)
    );
  });

  const handleCopy = async (text: string, key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const request = ++copyRequest.current;
    await writeTextWithFeedback(text, key, navigator.clipboard, {
      onSuccess: (resolvedKey) => {
        if (!isMounted.current || request !== copyRequest.current) return;
        setCopiedKey(resolvedKey);
        toast.success("Copied to clipboard");
        window.clearTimeout(resetTimeout.current);
        resetTimeout.current = window.setTimeout(() => {
          setCopiedKey(null);
          resetTimeout.current = undefined;
        }, 1500);
      },
      onError: () => {
        if (!isMounted.current || request !== copyRequest.current) return;
        toast.error("Failed to copy stack trace");
      },
    });
  };

  const toggleExpand = (fp: string) => {
    setExpandedFingerprint((prev) => (prev === fp ? null : fp));
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-red-500/10 flex items-center justify-center text-red-400">
            <Bug className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Error Intelligence & Fingerprinting</h1>
            <p className="text-xs text-muted-foreground">
              Intelligent error grouping, panic diagnostics, and autonomous root-cause triggers
            </p>
          </div>
        </div>

        <FormField label="Search error signatures" srOnly className="relative w-72">
          {({ id }) => (
            <>
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <Input
                id={id}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search error signatures..."
                className="pl-8 text-xs h-8"
              />
            </>
          )}
        </FormField>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Total Error Events
            </span>
            {errorQuery.isLoading ? (
              <div
                role="status"
                aria-label="Loading total error events"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : errorQuery.isError ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-red-400">{rows.length}</div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Distinct Error Signatures
            </span>
            {errorQuery.isLoading ? (
              <div
                role="status"
                aria-label="Loading distinct error signatures"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : errorQuery.isError ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-purple-400">
                {errorGroups.length}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Failing Services
            </span>
            {errorQuery.isLoading ? (
              <div
                role="status"
                aria-label="Loading failing services"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : errorQuery.isError ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-amber-400">
                {new Set(errorGroups.map((g) => g.service)).size}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Grouped Errors List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Error Groups ({formatHealthMetric(metricsUnavailable ? null : filteredGroups.length)})
          </h2>
        </div>

        {errorQuery.isLoading ? (
          <div className="p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
            Loading error events…
          </div>
        ) : errorQuery.isError ? (
          <div role="alert" className="p-12 text-center text-xs border border-destructive/30 rounded-xl bg-destructive/[0.05]">
            <p className="font-semibold text-destructive">Failed to load error events</p>
            <p className="mt-1 text-muted-foreground">{errorMessage(errorQuery.error)}</p>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
            {search.trim().length > 0
              ? "No error groups matching search query."
              : "No error events recorded in the active scope."}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredGroups.map((group, idx) => {
              const isExpanded = expandedFingerprint === group.fingerprint;
              const sample = group.sample_event;
              const panelId = `${accordionId}-panel-${idx}`;
              const incidentId =
                typeof sample.incident_id === "string" ? sample.incident_id.trim() : "";
              const traceId =
                typeof sample.trace_id === "string" ? sample.trace_id.trim() : "";

              return (
                <Card
                  key={group.fingerprint}
                  className="bg-card border-border/80 hover:border-border transition-all overflow-hidden shadow-sm"
                >
                  {/* Group Header Row */}
                  <div className="p-4 flex items-center justify-between gap-4 hover:bg-accent/30 transition-colors">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={isExpanded ? panelId : undefined}
                      onClick={() => toggleExpand(group.fingerprint)}
                      className="flex flex-1 min-w-0 items-center gap-3 overflow-hidden text-left cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      <span className="text-muted-foreground p-0.5 flex-shrink-0" aria-hidden="true">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </span>

                      <div className="space-y-1 overflow-hidden">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="destructive" className="font-mono text-[10px]">
                            {group.error_code}
                          </Badge>
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            {group.service}
                          </Badge>
                          <span className="font-mono text-xs font-bold text-foreground truncate">
                            {group.error_type}
                          </span>
                        </div>

                        <p className="text-xs text-muted-foreground font-mono truncate max-w-xl">
                          {group.message_pattern}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 flex-shrink-0">
                      <div className="text-right">
                        <div className="font-mono font-bold text-sm text-red-400">
                          {group.count} events
                        </div>
                        <div className="text-[10px] text-muted-foreground font-mono">
                          Last: {group.last_seen.substring(11, 19)}
                        </div>
                      </div>

                      {incidentId ? (
                        <Button
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(
                              `/incidents?incident_id=${encodeURIComponent(incidentId)}`
                            );
                          }}
                          className="h-8 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white"
                        >
                          <BrainCircuit className="h-3.5 w-3.5" />
                          Cortex RCA
                        </Button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="flex flex-col items-end">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled
                              title="Cortex RCA requires an incident_id on the error event"
                              onClick={(e) => e.stopPropagation()}
                              className="h-8 text-xs gap-1.5"
                            >
                              <BrainCircuit className="h-3.5 w-3.5" />
                              Cortex RCA
                            </Button>
                            <span className="text-[10px] text-muted-foreground mt-0.5">
                              No incident ID
                            </span>
                          </div>
                          {traceId ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`);
                              }}
                              className="h-8 text-xs gap-1.5"
                            >
                              <GitBranch className="h-3.5 w-3.5" />
                              View Trace
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(
                                  `/explore?q=${encodeURIComponent(buildErrorExploreQuery(group.service))}`
                                );
                              }}
                              className="h-8 text-xs gap-1.5"
                            >
                              Open in Explore
                              <ArrowRight className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expanded Details: Stack Trace & Sample Events */}
                  {isExpanded && (() => {
                    const sampleError = normalizeLozaEvent(sample).error;
                    return (
                    <div id={panelId} className="p-4 pt-0 border-t border-border/50 bg-muted/15 space-y-3">
                      {Boolean(sampleError?.stack) && (
                        <div className="space-y-1.5 pt-3">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Sample Stack Trace
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => handleCopy(String(sampleError?.stack), group.fingerprint, e)}
                              className="h-6 text-xs gap-1"
                            >
                              {copiedKey === group.fingerprint ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              Copy
                            </Button>
                          </div>
                          <pre className="p-3 rounded-lg bg-black/40 text-[11px] font-mono text-red-300 overflow-x-auto border border-border/70 leading-relaxed">
                            {String(sampleError?.stack)}
                          </pre>
                        </div>
                      )}

                      <div className="pt-2 flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground font-mono">
                          Fingerprint: <code>{group.fingerprint}</code>
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            navigate(
                              `/explore?q=${encodeURIComponent(buildErrorExploreQuery(group.service))}`
                            )
                          }
                          className="h-7 text-xs gap-1.5"
                        >
                          Query Events in Explore
                          <ArrowRight className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                    );
                  })()}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
