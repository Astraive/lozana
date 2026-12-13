import {
  ArrowRight,
  BellOff,
  Copy,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  Pin,
  Play,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  formatInterval,
  formatMeasuredValue,
  formatThreshold,
  hasLqlTimestampFilter,
} from "@/lib/alerts-evaluator";
import { cn } from "@/lib/utils";
import type {
  AlertMonitor,
  MonitorEvaluationResult,
  NotificationChannel,
} from "@/types/alerts";

export function isMonitorSilenced(monitor: AlertMonitor): boolean {
  if (!monitor.silencedUntil) return false;
  const ts = Date.parse(monitor.silencedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

interface MonitorCardProps {
  monitor: AlertMonitor;
  channels: NotificationChannel[];
  evaluation?: MonitorEvaluationResult;
  selected?: boolean;
  onSelect: (monitor: AlertMonitor) => void;
  onTestNow: (monitor: AlertMonitor) => void;
  onSilence: (monitor: AlertMonitor) => void;
  onUnsilence: (monitor: AlertMonitor) => void;
  onRunInExplore: (monitor: AlertMonitor) => void;
  onPinToDashboard: (monitor: AlertMonitor) => void;
  onEdit: (monitor: AlertMonitor) => void;
  onDuplicate: (monitor: AlertMonitor) => void;
  onToggle: (monitor: AlertMonitor) => void;
  onDelete: (monitor: AlertMonitor) => void;
}

export function MonitorCard({
  monitor,
  channels,
  evaluation,
  selected = false,
  onSelect,
  onTestNow,
  onSilence,
  onUnsilence,
  onRunInExplore,
  onPinToDashboard,
  onEdit,
  onDuplicate,
  onToggle,
  onDelete,
}: MonitorCardProps) {
  const isCritical = monitor.severity === "critical";
  const isWarning = monitor.severity === "warning";
  const isRunning = evaluation?.status === "running";
  const silenced = isMonitorSilenced(monitor);
  const hasCustomTimestampFilter = hasLqlTimestampFilter(monitor.query);

  // Determine effective state badge (prioritize local test result if present, else Cortex state)
  const effectiveState = (() => {
    if (!monitor.enabled) return "paused";
    if (evaluation && evaluation.status !== "idle" && evaluation.status !== "running") {
      if (evaluation.status === "breaching") return "firing";
      if (evaluation.status === "error") return "error";
      return "ok";
    }
    return monitor.state || "pending";
  })();

  const effectiveValue =
    evaluation &&
    evaluation.status !== "idle" &&
    evaluation.status !== "running" &&
    evaluation.value !== null
      ? evaluation.value
      : monitor.lastValue ?? null;

  const linkedChannels = monitor.channelIds
    .map((id) => channels.find((ch) => ch.id === id))
    .filter((ch): ch is NotificationChannel => Boolean(ch));

  const windowLabel = hasCustomTimestampFilter
    ? "query time filter"
    : monitor.window === "none"
      ? "no window"
      : `${monitor.window} window`;
  const scheduleLabel = monitor.enabled
    ? `${formatInterval(monitor.intervalSeconds)} · ${windowLabel}`
    : `Paused · ${windowLabel}`;

  const stateBadgeConfig = (() => {
    if (effectiveState === "paused") {
      return {
        label: "Paused",
        dot: "bg-muted-foreground",
        cls: "bg-muted/50 text-muted-foreground border-border",
      };
    }
    if (effectiveState === "firing") {
      return {
        label: silenced ? "Firing (Silenced)" : "Firing",
        dot: "bg-destructive",
        cls: "bg-destructive/15 text-destructive border-destructive/30",
      };
    }
    if (effectiveState === "error") {
      return {
        label: "Error",
        dot: "bg-destructive",
        cls: "bg-destructive/15 text-destructive border-destructive/30",
      };
    }
    if (effectiveState === "ok" || effectiveState === "resolved") {
      return {
        label: effectiveState === "resolved" ? "Resolved" : "OK",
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
    <article
      role="button"
      tabIndex={0}
      aria-label={`Select monitor ${monitor.name}`}
      aria-pressed={selected}
      onClick={() => onSelect(monitor)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(monitor);
        }
      }}
      className={cn(
        "bg-card border rounded-xl p-4 flex flex-col justify-between gap-3.5 transition-all cursor-pointer text-left",
        selected
          ? "border-primary ring-1 ring-primary/40 shadow-sm"
          : "border-border hover:border-border/80 hover:bg-card/90",
        !monitor.enabled && "opacity-75",
      )}
    >
      {/* Top Row: Monitor Name + Severity + Live State */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <h2 className="text-sm font-semibold text-foreground truncate">
            {monitor.name}
          </h2>
          {monitor.enabled && (
            <Badge
              variant="outline"
              className={cn(
                "text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0 h-5",
                isCritical &&
                  "bg-destructive/15 text-destructive border-destructive/30",
                isWarning &&
                  "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
                !isCritical &&
                  !isWarning &&
                  "bg-primary/15 text-primary border-primary/30",
              )}
            >
              {monitor.severity}
            </Badge>
          )}
        </div>

        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md border shrink-0",
            stateBadgeConfig.cls,
          )}
        >
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 rounded-full", stateBadgeConfig.dot)}
          />
          {stateBadgeConfig.label}
        </span>
      </div>

      {/* LQL Query Box */}
      <div className="bg-background/80 border border-border/70 rounded-lg px-3 py-2 font-mono text-xs text-foreground/90 overflow-x-auto whitespace-nowrap">
        <code>{monitor.query}</code>
      </div>

      {/* 2-Column Threshold & Current Readout */}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <div className="text-[11px] text-muted-foreground">Threshold</div>
          <div className="font-mono font-medium text-foreground mt-0.5">
            {formatThreshold(monitor.operator, monitor.threshold, monitor.window)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-muted-foreground">Current</div>
          <div className="font-mono font-medium mt-0.5">
            {isRunning ? (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
                Testing...
              </span>
            ) : evaluation?.status === "error" ||
              (!evaluation && monitor.state === "error") ? (
              <span
                className="text-destructive truncate block"
                title={evaluation?.error || monitor.lastError}
              >
                Error
              </span>
            ) : effectiveValue !== null ? (
              <span
                className={cn(
                  effectiveState === "firing"
                    ? "text-destructive"
                    : "text-emerald-600 dark:text-emerald-400",
                )}
              >
                {formatMeasuredValue(effectiveValue, monitor.window)}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </div>
        </div>
      </div>

      {/* Schedule & Notification Channel Chips */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground min-h-[24px]">
        <span className="truncate">{scheduleLabel}</span>
        {linkedChannels.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {linkedChannels.slice(0, 2).map((ch) => (
              <span
                key={ch.id}
                className="px-1.5 py-0.5 rounded bg-muted/60 border border-border/80 text-[10px] font-medium text-foreground/80 truncate max-w-[110px]"
                title={`${ch.name} (${ch.type})`}
              >
                {ch.name}
              </span>
            ))}
            {linkedChannels.length > 2 && (
              <span className="px-1.5 py-0.5 rounded bg-muted/60 border border-border/80 text-[10px] font-medium text-muted-foreground">
                +{linkedChannels.length - 2}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div
        className="pt-2.5 border-t border-border/70 flex items-center justify-between gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5">
          {monitor.enabled ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs gap-1 hover:text-foreground"
                onClick={() => onTestNow(monitor)}
              >
                {isRunning && <Loader2 className="h-3 w-3 animate-spin" />}
                Test Now
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(
                  "h-7 px-2.5 text-xs gap-1",
                  silenced
                    ? "border-amber-500/40 text-amber-600 dark:text-amber-300"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() =>
                  silenced ? onUnsilence(monitor) : onSilence(monitor)
                }
              >
                {silenced ? (
                  <>
                    <BellOff className="h-3 w-3" />
                    Unsilence
                  </>
                ) : (
                  "Silence"
                )}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs gap-1 hover:text-foreground"
              onClick={() => onToggle(monitor)}
            >
              <Play className="h-3 w-3" />
              Resume
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-primary hover:text-primary hover:bg-primary/10 gap-1"
            onClick={() => onRunInExplore(monitor)}
          >
            Run in Explore
            <ArrowRight className="h-3 w-3" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  aria-label={`More actions for ${monitor.name}`}
                  title="More actions"
                />
              }
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => onEdit(monitor)}>
                <Pencil className="h-3.5 w-3.5" />
                Edit Monitor
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onPinToDashboard(monitor)}>
                <Pin className="h-3.5 w-3.5" />
                Pin to Dashboard
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDuplicate(monitor)}>
                <Copy className="h-3.5 w-3.5" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onToggle(monitor)}>
                {monitor.enabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    Pause Monitor
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Enable Monitor
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive hover:text-destructive"
                onClick={() => onDelete(monitor)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Monitor
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </article>
  );
}
