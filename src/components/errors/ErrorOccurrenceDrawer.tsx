import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BrainCircuit,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitBranch,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { writeTextWithFeedback } from "@/lib/clipboard";
import { errorMessage } from "@/lib/page-logic";
import {
  formatErrorTimestamp,
  type NormalizedErrorGroup,
  type NormalizedErrorOccurrence,
} from "@/lib/errors/error-groups";

export interface ErrorOccurrenceDrawerProps {
  group: NormalizedErrorGroup;
  occurrences: NormalizedErrorOccurrence[];
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  onClose: () => void;
  onExplore: (group: NormalizedErrorGroup) => void;
  onViewTrace: (traceId: string) => void;
  onReconstructCortex: (incidentOrTraceId: string) => void;
}

export function ErrorOccurrenceDrawer({
  group,
  occurrences,
  isLoading,
  isError,
  error,
  onClose,
  onExplore,
  onViewTrace,
  onReconstructCortex,
}: ErrorOccurrenceDrawerProps) {
  const [occurrenceIndex, setOccurrenceIndex] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const copyRequestRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      copyRequestRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const totalOccurrences = occurrences.length;
  const safeIndex = totalOccurrences > 0 ? Math.min(occurrenceIndex, totalOccurrences - 1) : 0;
  const activeOccurrence = totalOccurrences > 0 ? occurrences[safeIndex] : null;

  const traceId = activeOccurrence?.trace_id || "";
  const incidentId = activeOccurrence?.incident_id || "";
  const cortexTargetId = incidentId || traceId;
  const effectiveStatus = activeOccurrence?.status_code ?? activeOccurrence?.http_status;
  const routeDisplay = activeOccurrence?.route || activeOccurrence?.path || "—";
  const showSeparatePath =
    Boolean(activeOccurrence?.path) &&
    Boolean(activeOccurrence?.route) &&
    activeOccurrence?.path !== activeOccurrence?.route;
  const showSeparateHttpStatus =
    activeOccurrence?.status_code !== undefined &&
    activeOccurrence?.http_status !== undefined &&
    activeOccurrence.status_code !== activeOccurrence.http_status;

  const handleCopy = (text: string, key: string) => {
    const request = ++copyRequestRef.current;
    void writeTextWithFeedback(text, key, navigator.clipboard, {
      onSuccess: (copiedItemKey) => {
        if (!isMountedRef.current || request !== copyRequestRef.current) return;
        setCopiedKey(copiedItemKey);
        toast.success("Copied to clipboard");
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
      },
      onError: () => {
        if (!isMountedRef.current || request !== copyRequestRef.current) return;
        toast.error("Failed to copy to clipboard");
      },
    });
  };

  return (
    <aside
      aria-label="Occurrence triage drawer"
      className="bg-card border border-border rounded-lg flex flex-col min-h-0 shadow-lg overflow-hidden"
    >
      {/* Drawer Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-muted/20 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <h2 className="text-sm font-mono font-bold text-foreground truncate">
            {group.error_type}
          </h2>
          <Badge variant="destructive" className="font-mono text-[10px] shrink-0">
            {group.error_code}
          </Badge>
          <Badge variant="secondary" className="font-mono text-[10px] shrink-0">
            {group.service}
          </Badge>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close drawer"
          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Occurrence Stepper Bar */}
      <div className="px-4 py-2 border-b border-border bg-muted/10 flex items-center justify-between gap-2 flex-wrap text-xs shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-foreground font-medium tabular-nums">
            {isLoading
              ? "Loading occurrences…"
              : totalOccurrences > 0
              ? `Occurrence ${safeIndex + 1} of ${totalOccurrences}`
              : "Occurrence 0 of 0"}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading || safeIndex <= 0}
              onClick={() => setOccurrenceIndex((prev) => Math.max(0, prev - 1))}
              className="h-6 px-2 text-[11px] gap-1"
            >
              <ChevronLeft className="h-3 w-3" />
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading || safeIndex >= totalOccurrences - 1}
              onClick={() =>
                setOccurrenceIndex((prev) => Math.min(Math.max(0, totalOccurrences - 1), prev + 1))
              }
              className="h-6 px-2 text-[11px] gap-1"
            >
              Next
              <ChevronRight className="h-3 w-3" />
            </Button>
          </div>
        </div>

        {activeOccurrence?.timestamp && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {formatErrorTimestamp(activeOccurrence.timestamp, "full")}
          </span>
        )}
      </div>

      {/* Drawer Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {isLoading ? (
          <div
            role="status"
            aria-label="Loading error occurrences"
            className="space-y-3 py-6"
          >
            <div className="h-24 rounded-md bg-muted/60 animate-pulse" />
            <div className="h-32 rounded-md bg-muted/60 animate-pulse" />
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="p-4 rounded-md border border-destructive/30 bg-destructive/[0.05] text-xs"
          >
            <p className="font-semibold text-destructive">Failed to load occurrences</p>
            <p className="mt-1 text-muted-foreground">{errorMessage(error)}</p>
          </div>
        ) : !activeOccurrence ? (
          <div className="p-6 text-center text-xs text-muted-foreground border border-dashed border-border rounded-md">
            No individual occurrences found for this error group in the selected window.
          </div>
        ) : (
          <>
            {/* Error message summary */}
            {activeOccurrence.error_message && (
              <div className="rounded-md bg-background/60 border border-border px-3 py-2 text-xs font-mono text-foreground break-words">
                {activeOccurrence.error_message}
              </div>
            )}

            {/* Request & Runtime Context Grid */}
            <div>
              <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase mb-2">
                Request &amp; Runtime Context
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 bg-background/60 border border-border rounded-md p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground shrink-0">Method</dt>
                  <dd className="font-mono font-medium text-emerald-400 truncate">
                    {activeOccurrence.method || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground shrink-0">Status</dt>
                  <dd
                    className={`font-mono font-medium truncate ${
                      effectiveStatus !== undefined && effectiveStatus >= 400
                        ? "text-rose-400"
                        : "text-foreground"
                    }`}
                  >
                    {effectiveStatus !== undefined ? String(effectiveStatus) : "—"}
                  </dd>
                </div>

                {showSeparateHttpStatus && (
                  <div className="flex items-center justify-between gap-2 sm:col-span-2 border-t border-border/60 pt-1.5">
                    <dt className="text-muted-foreground shrink-0">HTTP Status</dt>
                    <dd className="font-mono text-foreground truncate">
                      {String(activeOccurrence.http_status)}
                    </dd>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 sm:col-span-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Route</dt>
                  <dd className="font-mono text-foreground truncate" title={routeDisplay}>
                    {routeDisplay}
                  </dd>
                </div>

                {showSeparatePath && (
                  <div className="flex items-center justify-between gap-2 sm:col-span-2 border-t border-border/60 pt-1.5">
                    <dt className="text-muted-foreground shrink-0">Path</dt>
                    <dd
                      className="font-mono text-foreground truncate"
                      title={activeOccurrence.path}
                    >
                      {activeOccurrence.path}
                    </dd>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Release</dt>
                  <dd className="font-mono text-foreground truncate">
                    {activeOccurrence.release || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Environment</dt>
                  <dd className="font-mono text-foreground truncate">
                    {activeOccurrence.environment || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Trace ID</dt>
                  <dd
                    className={`font-mono truncate ${
                      traceId ? "text-purple-400" : "text-muted-foreground"
                    }`}
                    title={traceId || "—"}
                  >
                    {traceId || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">User</dt>
                  <dd className="font-mono text-foreground truncate" title={activeOccurrence.user || "—"}>
                    {activeOccurrence.user || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Tenant</dt>
                  <dd
                    className="font-mono text-foreground truncate"
                    title={activeOccurrence.tenant || "—"}
                  >
                    {activeOccurrence.tenant || "—"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                  <dt className="text-muted-foreground shrink-0">Event ID</dt>
                  <dd
                    className="font-mono text-foreground truncate"
                    title={activeOccurrence.event_id || "—"}
                  >
                    {activeOccurrence.event_id || "—"}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Stack Trace Panel */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Stack Trace
                </h3>
                {activeOccurrence.error_stack && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopy(activeOccurrence.error_stack, "stack")}
                    className="h-6 px-2 text-[11px] gap-1"
                  >
                    {copiedKey === "stack" ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy
                  </Button>
                )}
              </div>

              {activeOccurrence.error_stack ? (
                <pre className="bg-background/80 border border-border rounded-md p-3 text-[11px] font-mono text-foreground leading-relaxed overflow-x-auto max-h-64">
                  <code>{activeOccurrence.error_stack}</code>
                </pre>
              ) : (
                <div className="bg-background/60 border border-dashed border-border rounded-md p-3 text-xs text-muted-foreground">
                  No stack trace recorded for this occurrence.
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Drawer Footer Action Bar */}
      <div className="px-4 py-3 border-t border-border bg-muted/20 space-y-2 shrink-0">
        <div className="flex items-center justify-end gap-2 flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onExplore(group)}
            className="h-8 text-xs gap-1.5"
          >
            Query Events in Explore
            <ArrowRight className="h-3 w-3" />
          </Button>

          {traceId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onViewTrace(traceId)}
              className="h-8 text-xs gap-1.5"
            >
              <GitBranch className="h-3.5 w-3.5" />
              View Trace
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            disabled={!cortexTargetId}
            title={
              cortexTargetId
                ? "Reconstruct root cause in Cortex"
                : "Cortex RCA requires a real incident_id or trace_id on this occurrence"
            }
            aria-describedby={!cortexTargetId ? "cortex-rca-disabled-reason" : undefined}
            onClick={() => {
              if (cortexTargetId) onReconstructCortex(cortexTargetId);
            }}
            className="h-8 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
          >
            <BrainCircuit className="h-3.5 w-3.5" />
            Cortex RCA
          </Button>
        </div>

        {!isLoading && !cortexTargetId && (
          <p
            id="cortex-rca-disabled-reason"
            className="text-[11px] text-muted-foreground text-right"
          >
            Cortex RCA is disabled because this occurrence has no incident_id or trace_id.
          </p>
        )}
      </div>
    </aside>
  );
}
