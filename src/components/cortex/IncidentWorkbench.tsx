import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { IncidentGraphViewer } from "./IncidentGraphViewer";
import { submitRemediationFeedback } from "@/lib/api/cortex";
import { lqlStringLiteral } from "@/lib/lql/query-contract";
import {
  BrainCircuit,
  Flame,
  AlertTriangle,
  Clock,
  ThumbsUp,
  ThumbsDown,
  Copy,
  Check,
  Terminal,
  History,
  Sparkles,
  ExternalLink,
  ChevronDown,
  FileText,
} from "lucide-react";
import { toast } from "sonner";
import type { CortexReconstruction, IncidentGraph, IncidentSeverity } from "@/types/cortex";

interface IncidentWorkbenchProps {
  reconstruction: CortexReconstruction;
  incidentGraph?: IncidentGraph | null;
  graphLoading?: boolean;
  graphError?: string | null;
  onRetryGraph?: () => void;
  onSelectIncident?: (incidentId: string) => void;
}

export type FeedbackVote = "helpful" | "unhelpful";

const SEVERITY_BADGE_CLASSES: Record<IncidentSeverity, string> = {
  critical: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  high: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  medium: "bg-sky-500/15 text-sky-300 border-sky-500/25",
  low: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  unknown: "bg-muted/60 text-muted-foreground border-border",
};

function SafeRouterLink({
  to,
  className,
  onClick,
  children,
}: {
  to: string;
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className} onClick={onClick}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className} onClick={onClick}>
      {children}
    </a>
  );
}

export function buildEventExploreHref(eventId: string): string {
  const query = `from events | where event_id = ${lqlStringLiteral(eventId)} | limit 100`;
  return `/explore?q=${encodeURIComponent(query)}`;
}

/**
 * Returns the next feedback state for a vote submission.
 *
 * A vote is only reflected in the UI once the backend confirms it. On failure
 * the previous state is returned untouched so a rejected vote is never left
 * rendered as "selected" (which would falsely tell an operator it was recorded).
 */
export function resolveFeedbackVote(
  prev: Record<string, FeedbackVote>,
  remediationId: string,
  vote: FeedbackVote,
  submissionSucceeded: boolean
): Record<string, FeedbackVote> {
  if (!submissionSucceeded) return prev;
  return { ...prev, [remediationId]: vote };
}

/**
 * Attempt a clipboard write and report whether it actually succeeded.
 *
 * `Clipboard.writeText` returns a promise that can reject (e.g. permission
 * denied or a non-secure context), and `navigator.clipboard` itself may be
 * unavailable. Both cases are captured here so callers never report success
 * for a failed write and never leak an unhandled rejection.
 */
export async function copyTextToClipboard(
  text: string,
  writeText: (value: string) => Promise<void> = (value) => navigator.clipboard.writeText(value)
): Promise<boolean> {
  try {
    await writeText(text);
    return true;
  } catch {
    return false;
  }
}

function formatBreakdownPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value <= 1 ? value * 100 : value)));
}

export function IncidentWorkbench({
  reconstruction,
  incidentGraph,
  graphLoading = false,
  graphError = null,
  onRetryGraph,
  onSelectIncident,
}: IncidentWorkbenchProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedbackState, setFeedbackState] = useState<Record<string, FeedbackVote>>({});
  const [explainOpen, setExplainOpen] = useState(false);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyRequestRef = useRef(0);

  useEffect(() => {
    return () => {
      copyRequestRef.current += 1;
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = (text: string, id: string) => {
    const requestId = ++copyRequestRef.current;
    void copyTextToClipboard(text).then((copied) => {
      if (requestId !== copyRequestRef.current) return;
      if (!copied) {
        toast.error("Failed to copy command to clipboard");
        return;
      }

      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
      setCopiedId(id);
      toast.success("Command copied to clipboard");
      copyResetTimerRef.current = setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopiedId(null);
      }, 1500);
    });
  };

  const handleFeedback = async (remediationId: string, vote: FeedbackVote) => {
    try {
      await submitRemediationFeedback({
        incident_id: reconstruction.incident_id,
        remediation_id: remediationId,
        vote,
      });
      // Commit the vote only after the backend confirms it was recorded.
      setFeedbackState((prev) => resolveFeedbackVote(prev, remediationId, vote, true));
      toast.success(`Feedback recorded: marked as ${vote}`);
    } catch {
      // No optimistic update was applied, but make the rollback explicit so a
      // failed submission can never leave a vote rendered as selected.
      setFeedbackState((prev) => resolveFeedbackVote(prev, remediationId, vote, false));
      toast.error("Failed to submit feedback to Cortex backend");
    }
  };

  const confidencePct = Math.round(
    reconstruction.confidence <= 1 ? reconstruction.confidence * 100 : reconstruction.confidence
  );
  const severityClass =
    SEVERITY_BADGE_CLASSES[reconstruction.severity] ?? SEVERITY_BADGE_CLASSES.unknown;
  const warnings = reconstruction.warnings ?? [];
  const showWarningBanner = Boolean(reconstruction.partial) || warnings.length > 0;
  const explainReport = reconstruction.explain_report;

  return (
    <div className="space-y-5 pb-12">
      {/* Top Banner: Incident Radar & Confidence */}
      <Card className="bg-card border-border shadow-sm overflow-hidden">
        <div className="p-5 border-b border-border/80 bg-gradient-to-r from-purple-950/30 via-card to-card space-y-4">
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge
                  variant="outline"
                  className={`text-xs font-mono uppercase px-2 py-0.5 ${severityClass}`}
                >
                  {reconstruction.severity}
                </Badge>
                <Badge variant="secondary" className="font-mono text-xs">
                  {reconstruction.root_cause_service}
                </Badge>
                {reconstruction.status && (
                  <Badge
                    variant="outline"
                    className={`text-xs font-mono capitalize ${
                      reconstruction.status === "active"
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                        : "text-muted-foreground border-border"
                    }`}
                  >
                    {reconstruction.status}
                  </Badge>
                )}
                <Badge variant="outline" className="text-xs text-purple-400 border-purple-500/30 font-mono">
                  {confidencePct}% Confidence
                </Badge>
              </div>

              <h2 className="text-lg font-bold text-foreground">
                {reconstruction.title}
              </h2>

              <p className="text-xs text-muted-foreground font-mono flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                Started: {reconstruction.started_at}
                {reconstruction.resolved_at && ` • Resolved: ${reconstruction.resolved_at}`}
              </p>
            </div>

            {/* Confidence Gauge */}
            <div className="flex flex-col items-end gap-1.5">
              <div className="flex items-center gap-2">
                <BrainCircuit className="h-5 w-5 text-purple-400" />
                <span className="text-2xl font-black font-mono text-purple-400">
                  {confidencePct}%
                </span>
              </div>
              <div className="w-32 h-2 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-purple-500 transition-all duration-500"
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Root Cause Summary Box */}
          <div className="p-4 rounded-xl bg-purple-500/10 border border-purple-500/20 space-y-1.5">
            <div className="flex items-center gap-2 text-purple-400 text-xs font-bold uppercase tracking-wider">
              <Flame className="h-4 w-4" />
              <span>Identified Root Cause</span>
            </div>
            <p className="text-sm font-semibold text-foreground">
              {reconstruction.root_cause_summary}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {reconstruction.summary}
            </p>
          </div>
        </div>
      </Card>

      {/* Partial Reconstruction / Enrichment Warning Banner */}
      {showWarningBanner && (
        <div
          role="alert"
          className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex items-start gap-2.5 text-xs text-amber-300"
        >
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium">
              {warnings.length > 0
                ? warnings[0]
                : "Partial reconstruction: one or more Cortex enrichment subsystems did not complete."}
            </p>
            {warnings.length > 1 && (
              <ul className="list-disc pl-4 space-y-0.5 text-amber-200/90">
                {warnings.slice(1).map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Causal Chain Timeline & Graph */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left Column: Step-by-Step Causal Chain */}
        <div className="xl:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-primary" />
              Causal Chain Timeline ({reconstruction.causal_chain.length} events)
            </h3>
          </div>

          <div className="space-y-3 relative before:absolute before:left-3 before:top-3 before:bottom-3 before:w-0.5 before:bg-border">
            {reconstruction.causal_chain.map((step, idx) => (
              <div key={step.id || idx} className="flex items-start gap-3 pl-8 relative">
                <div
                  className={`absolute left-2 top-2.5 h-2.5 w-2.5 rounded-full ring-4 ring-background ${
                    step.is_root_cause ? "bg-rose-500 ring-rose-500/30" : "bg-purple-500"
                  }`}
                />

                <Card
                  className={`flex-1 bg-card border transition-all ${
                    step.is_root_cause
                      ? "border-rose-500/40 shadow-sm bg-rose-500/[0.04]"
                      : "border-border/70"
                  }`}
                >
                  <CardContent className="p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {step.service}
                        </Badge>
                        {step.is_root_cause && (
                          <Badge variant="destructive" className="text-[10px] uppercase font-mono">
                            Culprit Root Cause
                          </Badge>
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                        {step.timestamp}
                      </span>
                    </div>

                    <p className="text-xs text-foreground font-mono leading-relaxed">
                      {step.description}
                    </p>

                    {step.event_id && (
                      <div className="pt-1 flex items-center gap-2">
                        <SafeRouterLink
                          to={buildEventExploreHref(step.event_id)}
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-purple-300 hover:text-purple-200 underline underline-offset-2 transition-colors"
                        >
                          <span>{step.event_id}</span>
                          <ExternalLink className="h-3 w-3" />
                        </SafeRouterLink>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Causal DAG Graph, Explainability & Symptoms */}
        <div className="xl:col-span-6 space-y-5">
          {/* Causal DAG (always rendered so inline fallback shows on 404/error) */}
          <IncidentGraphViewer
            graph={incidentGraph}
            loading={graphLoading}
            error={graphError}
            onRetry={onRetryGraph}
          />

          {/* Collapsible Explainability & Gaps Panel */}
          {explainReport && (
            <Card className="bg-card border-border shadow-sm">
              <button
                type="button"
                onClick={() => setExplainOpen((prev) => !prev)}
                aria-expanded={explainOpen}
                className="w-full p-4 flex items-center justify-between text-left hover:bg-muted/20 transition-colors rounded-xl"
              >
                <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <FileText className="h-4 w-4 text-purple-400" />
                  Explainability &amp; Gaps
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-muted-foreground transition-transform ${
                    explainOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {explainOpen && (
                <CardContent className="px-4 pb-4 pt-0 space-y-4 border-t border-border/70">
                  {/* Confidence Breakdown */}
                  <div className="pt-3 space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Confidence Breakdown
                    </h4>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          ["Causal Chain", explainReport.confidence_breakdown.causal_chain_strength],
                          ["Symptom Coverage", explainReport.confidence_breakdown.symptom_coverage],
                          ["Historical Match", explainReport.confidence_breakdown.historical_match],
                          ["Remediation", explainReport.confidence_breakdown.remediation_confidence],
                        ] as const
                      ).map(([label, rawVal]) => {
                        const pct = formatBreakdownPct(rawVal);
                        return (
                          <div key={label} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground">{label}</span>
                              <span className="font-mono text-foreground">{pct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-purple-500/80 rounded-full"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Key Findings */}
                  {explainReport.key_findings.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Key Findings
                      </h4>
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {explainReport.key_findings.map((finding, idx) => (
                          <li key={idx} className="leading-relaxed">
                            • <span className="text-foreground/90">{finding}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Data Gaps */}
                  {explainReport.data_gaps.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                        Data Gaps
                      </h4>
                      <ul className="space-y-1 text-xs text-amber-200/90">
                        {explainReport.data_gaps.map((gap, idx) => (
                          <li key={idx} className="leading-relaxed">
                            • {gap}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Alternative Hypotheses */}
                  {explainReport.alternative_hypotheses.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Alternative Hypotheses
                      </h4>
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {explainReport.alternative_hypotheses.map((hyp, idx) => (
                          <li key={idx} className="leading-relaxed">
                            • {hyp}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              )}
            </Card>
          )}

          {/* Symptoms List */}
          {reconstruction.symptoms && reconstruction.symptoms.length > 0 && (
            <Card className="bg-card border-border">
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  Observed Symptoms ({reconstruction.symptoms.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-1 space-y-1.5">
                {reconstruction.symptoms.map((symptom, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs font-mono p-2 rounded bg-muted/30 border border-border/40">
                    <div className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                    <span>{symptom}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Suggested Remediations & Operator Actions */}
      <div className="space-y-4 pt-4 border-t border-border">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          Suggested Remediations &amp; Operator Runbook ({reconstruction.remediations.length})
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reconstruction.remediations.map((rem) => {
            const currentVote = feedbackState[rem.id];

            return (
              <Card key={rem.id} className="bg-card border-border shadow-sm space-y-2">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle as="h4" className="text-sm font-bold">{rem.action}</CardTitle>
                    <Badge
                      variant="outline"
                      className={`text-[10px] uppercase font-mono ${
                        rem.urgency === "immediate"
                          ? "bg-red-500/10 text-red-400 border-red-500/30"
                          : "bg-blue-500/10 text-blue-400 border-blue-500/30"
                      }`}
                    >
                      {rem.urgency}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs leading-relaxed pt-1">
                    {rem.description}
                  </CardDescription>
                </CardHeader>

                <CardContent className="p-4 pt-0 space-y-3">
                  {rem.command && (
                    <div className="p-2.5 rounded-lg bg-black/40 border border-border flex items-center justify-between gap-2 font-mono text-xs text-foreground">
                      <div className="flex items-center gap-2 overflow-x-auto">
                        <Terminal className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                        <code className="text-[11px] select-all">{rem.command}</code>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopy(rem.command!, rem.id)}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground flex-shrink-0"
                      >
                        {copiedId === rem.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Feedback Buttons */}
                  <div className="flex items-center justify-between pt-1 border-t border-border/40 text-[11px]">
                    <span className="text-muted-foreground">Was this remediation accurate?</span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleFeedback(rem.id, "helpful")}
                        className={`h-7 text-xs gap-1 ${
                          currentVote === "helpful" ? "text-emerald-400 bg-emerald-500/15" : "text-muted-foreground"
                        }`}
                      >
                        <ThumbsUp className="h-3 w-3" />
                        Helpful
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleFeedback(rem.id, "unhelpful")}
                        className={`h-7 text-xs gap-1 ${
                          currentVote === "unhelpful" ? "text-red-400 bg-red-500/15" : "text-muted-foreground"
                        }`}
                      >
                        <ThumbsDown className="h-3 w-3" />
                        Unhelpful
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Similar Historic Incidents */}
      {reconstruction.similar_incidents && reconstruction.similar_incidents.length > 0 && (
        <div className="space-y-3 pt-4 border-t border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-purple-400" />
            Similar Historic Incidents ({reconstruction.similar_incidents.length})
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {reconstruction.similar_incidents.map((hist) => (
              <SafeRouterLink
                key={hist.id}
                to={`/incidents?incident_id=${encodeURIComponent(hist.id)}`}
                onClick={onSelectIncident ? () => onSelectIncident(hist.id) : undefined}
                className="block p-3.5 rounded-lg border border-border bg-card hover:border-purple-500/50 hover:bg-purple-500/[0.04] transition-colors space-y-1.5 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-foreground truncate max-w-[220px]">
                    {hist.title}
                  </h4>
                  <Badge variant="outline" className="text-[10px] font-mono text-purple-400 shrink-0">
                    {Math.round(hist.similarity * 100)}% match
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {hist.resolution_summary}
                </p>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                  <span>{hist.id}</span>
                  <span>Resolved: {hist.resolved_at}</span>
                </div>
              </SafeRouterLink>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
