import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BellOff,
  CheckCircle2,
  Link2,
  Loader2,
  Pencil,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCortexMonitorHistory } from "@/lib/api/cortex-alerts";
import { formatMeasuredValue, formatThreshold } from "@/lib/alerts-evaluator";
import { cn } from "@/lib/utils";
import type {
  AlertEvaluationRecord,
  AlertMonitor,
  NotificationChannel,
  NotificationDeliveryRecord,
} from "@/types/alerts";
import { isMonitorSilenced } from "./MonitorCard";

interface MonitorDetailDrawerProps {
  monitor: AlertMonitor;
  channels: NotificationChannel[];
  storeHistory: AlertEvaluationRecord[];
  cortexSynced: boolean;
  onClose: () => void;
  onEdit: (monitor: AlertMonitor) => void;
  onSilence: (monitor: AlertMonitor, durationMinutes: number) => void;
  onUnsilence: (monitor: AlertMonitor) => void;
}

function formatDurationSince(iso?: string | null): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function formatUtcTime(iso: string): string {
  try {
    const d = new Date(iso);
    return (
      d.toISOString().slice(11, 19) + " UTC"
    );
  } catch {
    return iso;
  }
}

function formatStateLabel(state: string): string {
  switch (state) {
    case "ok":
      return "OK";
    case "firing":
      return "Firing";
    case "resolved":
      return "Resolved";
    case "pending":
      return "Pending";
    case "error":
      return "Error";
    default:
      return state;
  }
}

export function MonitorDetailDrawer({
  monitor,
  channels,
  storeHistory,
  cortexSynced,
  onClose,
  onEdit,
  onSilence,
  onUnsilence,
}: MonitorDetailDrawerProps) {
  const navigate = useNavigate();
  const [evaluations, setEvaluations] = useState<AlertEvaluationRecord[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDeliveryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    if (!cortexSynced) {
      return;
    }
    let active = true;
    const load = async () => {
      setLoadingHistory(true);
      try {
        const res = await getCortexMonitorHistory(monitor.id, 30);
        if (!active) return;
        setEvaluations(res.evaluations);
        setDeliveries(res.deliveries);
      } catch {
        if (!active) return;
        setEvaluations([]);
        setDeliveries([]);
      } finally {
        if (active) setLoadingHistory(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [monitor.id, monitor.lastEvaluatedAt, monitor.state, cortexSynced]);

  const displayedEvaluations = cortexSynced
    ? evaluations
    : storeHistory.filter((item) => item.monitorId === monitor.id);

  const transitions = displayedEvaluations.filter(
    (ev) => ev.transitioned || ev.state === "firing" || ev.state === "error",
  );
  const timelineItems =
    transitions.length > 0 ? transitions.slice(0, 8) : displayedEvaluations.slice(0, 8);

  const linkedChannels = monitor.channelIds
    .map((id) => channels.find((ch) => ch.id === id))
    .filter((ch): ch is NotificationChannel => Boolean(ch));

  const silenced = isMonitorSilenced(monitor);
  const stateDuration = formatDurationSince(monitor.lastTransitionAt);

  const statusPill = (() => {
    if (!monitor.enabled) {
      return {
        label: "Paused",
        dot: "bg-muted-foreground",
        cls: "bg-muted/50 text-muted-foreground border-border",
      };
    }
    if (monitor.state === "firing") {
      return {
        label: stateDuration ? `Firing for ${stateDuration}` : "Firing",
        dot: "bg-destructive",
        cls: "bg-destructive/15 text-destructive border-destructive/30",
      };
    }
    if (monitor.state === "error") {
      return {
        label: "Evaluation Error",
        dot: "bg-destructive",
        cls: "bg-destructive/15 text-destructive border-destructive/30",
      };
    }
    if (monitor.state === "ok" || monitor.state === "resolved") {
      return {
        label: monitor.state === "resolved" ? "Resolved" : "OK",
        dot: "bg-emerald-400",
        cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
      };
    }
    return {
      label: "Pending",
      dot: "bg-amber-400",
      cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    };
  })();

  return (
    <aside
      aria-label={`Details for ${monitor.name}`}
      className="bg-card border border-border rounded-xl p-5 flex flex-col gap-5 h-fit lg:sticky lg:top-4"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground truncate">
            {monitor.name}
          </h2>
          {monitor.description && (
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
              {monitor.description}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            aria-label={`Edit ${monitor.name}`}
            title="Edit Monitor"
            onClick={() => onEdit(monitor)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            aria-label="Close monitor details"
            title="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Status + Linked Incident Chips */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border",
            statusPill.cls,
          )}
        >
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 rounded-full", statusPill.dot)}
          />
          {statusPill.label}
        </span>

        {monitor.incidentId && (
          <button
            type="button"
            onClick={() => navigate("/incidents")}
            className="inline-flex items-center gap-1.5 text-xs font-mono font-medium px-2.5 py-1 rounded-md border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
            title="View correlated incident"
          >
            <Link2 className="h-3 w-3" />
            Incident {monitor.incidentId}
          </button>
        )}

        {silenced && (
          <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300">
            <BellOff className="h-3 w-3" />
            Silenced
          </span>
        )}
      </div>

      {/* Quick Silence */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Quick Silence
          </span>
          {silenced && (
            <button
              type="button"
              onClick={() => onUnsilence(monitor)}
              className="text-xs text-primary hover:underline font-medium"
            >
              Unsilence now
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: "15m", minutes: 15 },
            { label: "1h", minutes: 60 },
            { label: "24h", minutes: 24 * 60 },
          ].map((opt) => (
            <Button
              key={opt.label}
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs font-medium"
              onClick={() => onSilence(monitor, opt.minutes)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Configured Notification Routes */}
      <div className="space-y-2">
        <span className="text-xs font-medium text-muted-foreground block">
          Configured Notification Routes
        </span>
        {linkedChannels.length === 0 ? (
          <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2.5 text-xs text-muted-foreground flex items-center justify-between gap-2">
            <span>No notification channels attached.</span>
            <button
              type="button"
              onClick={() => onEdit(monitor)}
              className="text-primary hover:underline font-medium shrink-0"
            >
              Attach
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            {linkedChannels.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-2 w-2 rounded-full shrink-0",
                      ch.enabled ? "bg-emerald-400" : "bg-muted-foreground",
                    )}
                  />
                  <span className="font-medium text-foreground truncate">
                    {ch.name}
                  </span>
                </div>
                <span className="text-[11px] text-muted-foreground capitalize shrink-0">
                  {ch.type === "pagerduty" ? "PagerDuty" : ch.type}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent State Transitions */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Recent State Transitions
          </span>
          {loadingHistory && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
        </div>

        {timelineItems.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-lg border border-border/70 bg-background/60 px-3 py-3">
            No evaluation history recorded yet.
          </p>
        ) : (
          <ol className="relative border-l border-border/80 ml-1.5 space-y-3.5 pl-4">
            {timelineItems.map((ev) => {
              const isFiring = ev.state === "firing" || ev.state === "error";
              return (
                <li key={ev.id} className="relative text-xs">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute -left-[21px] top-1 h-2 w-2 rounded-full ring-2 ring-card",
                      isFiring
                        ? "bg-destructive"
                        : ev.state === "ok" || ev.state === "resolved"
                          ? "bg-emerald-400"
                          : "bg-amber-400",
                    )}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {formatStateLabel(ev.previousState)} &rarr;{" "}
                      {formatStateLabel(ev.state)}
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                      {formatUtcTime(ev.evaluatedAt)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">
                    {ev.error
                      ? `Error: ${ev.error}`
                      : ev.value !== null
                        ? `Measured: ${formatMeasuredValue(ev.value, monitor.window)} (threshold ${formatThreshold(monitor.operator, ev.threshold, monitor.window)})`
                        : "Evaluated by Cortex"}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Recent Deliveries (if any) */}
      {deliveries.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-border/70">
          <span className="text-xs font-medium text-muted-foreground block">
            Recent Deliveries
          </span>
          <div className="space-y-1.5">
            {deliveries.slice(0, 4).map((del) => (
              <div
                key={del.id}
                className="flex items-center justify-between gap-2 text-[11px] rounded-md bg-background/60 border border-border/60 px-2.5 py-1.5"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {del.status === "delivered" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  ) : del.status === "suppressed" ? (
                    <BellOff className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
                  )}
                  <span className="truncate text-foreground font-medium">
                    {del.channelName}
                  </span>
                  <span className="text-muted-foreground capitalize">
                    ({del.status})
                  </span>
                </div>
                <span className="font-mono text-muted-foreground shrink-0">
                  {formatUtcTime(del.deliveredAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
