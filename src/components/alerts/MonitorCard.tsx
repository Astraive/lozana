import {
  Activity,
  Bell,
  Clock,
  Copy,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Shield,
  Trash2,
  Zap,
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
  formatMeasuredValue,
  formatThreshold,
  formatWindowLabel,
  hasLqlTimestampFilter,
} from "@/lib/alerts-evaluator";
import { cn } from "@/lib/utils";
import type {
  AlertMonitor,
  MonitorEvaluationResult,
  MonitorIconKey,
} from "@/types/alerts";

const MONITOR_ICONS: Record<MonitorIconKey, typeof Shield> = {
  shield: Shield,
  zap: Zap,
  clock: Clock,
  activity: Activity,
  bell: Bell,
};

function formatTestedTime(isoTimestamp: string | null): string {
  if (!isoTimestamp) return "";
  try {
    return new Date(isoTimestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

interface MonitorCardProps {
  monitor: AlertMonitor;
  evaluation?: MonitorEvaluationResult;
  onTestNow: (monitor: AlertMonitor) => void;
  onRunInExplore: (monitor: AlertMonitor) => void;
  onPinToDashboard: (monitor: AlertMonitor) => void;
  onEdit: (monitor: AlertMonitor) => void;
  onDuplicate: (monitor: AlertMonitor) => void;
  onToggle: (monitor: AlertMonitor) => void;
  onDelete: (monitor: AlertMonitor) => void;
}

export function MonitorCard({
  monitor,
  evaluation,
  onTestNow,
  onRunInExplore,
  onPinToDashboard,
  onEdit,
  onDuplicate,
  onToggle,
  onDelete,
}: MonitorCardProps) {
  const Icon = MONITOR_ICONS[monitor.icon] ?? Bell;
  const isCritical = monitor.severity === "critical";
  const isWarning = monitor.severity === "warning";
  const isRunning = evaluation?.status === "running";
  const testedTime = formatTestedTime(evaluation?.evaluatedAt ?? null);
  const hasCustomTimestampFilter = hasLqlTimestampFilter(monitor.query);
  const windowLabel = formatWindowLabel(monitor.window);

  return (
    <article
      className={cn(
        "bg-card border border-border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors hover:border-border/80",
        !monitor.enabled && "opacity-70",
      )}
    >
      {/* Top Row: Icon, Title/Description, Severity */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={cn(
              "h-9 w-9 rounded-lg border flex items-center justify-center shrink-0",
              isCritical && "bg-destructive/10 border-destructive/20",
              isWarning && "bg-amber-500/10 border-amber-500/20",
              !isCritical && !isWarning && "bg-primary/10 border-primary/20",
            )}
          >
            <Icon
              className={cn(
                "h-4 w-4",
                isCritical && "text-destructive",
                isWarning && "text-amber-700 dark:text-amber-400",
                !isCritical && !isWarning && "text-primary",
              )}
            />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground truncate">
              {monitor.name}
            </h3>
            {monitor.description && (
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                {monitor.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!monitor.enabled && (
            <Badge
              variant="outline"
              className="text-[11px] font-medium px-2 py-0.5 border-border text-muted-foreground"
            >
              Paused
            </Badge>
          )}
          <Badge
            variant="outline"
            className={cn(
              "text-[11px] font-medium px-2 py-0.5",
              isCritical &&
                "bg-destructive/15 text-destructive border-destructive/25",
              isWarning &&
                "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
              !isCritical &&
                !isWarning &&
                "bg-primary/15 text-primary border-primary/30",
            )}
          >
            {monitor.severity}
          </Badge>
        </div>
      </div>

      {/* LQL Query Box */}
      <div className="bg-background/80 border border-border/70 rounded-lg px-3.5 py-2.5 font-mono text-xs text-foreground/90 overflow-x-auto whitespace-nowrap">
        <code>{monitor.query}</code>
      </div>

      {/* Threshold & Live Evaluation Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {hasCustomTimestampFilter ? (
            <Badge
              variant="outline"
              className="text-[11px] font-mono font-medium px-2 py-0.5 bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25"
              title="Query contains an explicit timestamp filter, which overrides the selected Time Window."
            >
              Query time filter
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className={cn(
                "text-[11px] font-mono font-medium px-2 py-0.5",
                monitor.window !== "none"
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-muted/50 text-muted-foreground border-border",
              )}
            >
              Window: {windowLabel}
            </Badge>
          )}
          <div>
            <span className="text-muted-foreground">Threshold:</span>
            <span className="font-mono text-primary font-medium ml-1.5">
              {formatThreshold(monitor.operator, monitor.threshold, monitor.window)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              Testing...
            </span>
          )}

          {!isRunning &&
            evaluation &&
            (evaluation.status === "ok" || evaluation.status === "breaching") &&
            evaluation.value !== null && (
              <>
                <span className="font-mono text-foreground/90">
                  Current: {formatMeasuredValue(evaluation.value, monitor.window)}
                </span>
                <span
                  className={cn(
                    "text-[11px] font-medium px-2 py-0.5 rounded-full border",
                    evaluation.status === "breaching"
                      ? "bg-destructive/15 text-destructive border-destructive/30"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
                  )}
                >
                  {evaluation.status === "breaching" ? "Breaching" : "OK"}
                </span>
                {testedTime && (
                  <span
                    className="text-[11px] text-muted-foreground/80 font-mono"
                    title={`Last tested at ${testedTime}`}
                  >
                    {testedTime}
                  </span>
                )}
              </>
            )}

          {!isRunning && evaluation?.status === "error" && (
            <span
              className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-destructive/15 text-destructive border border-destructive/30 max-w-[220px] truncate"
              title={evaluation.error}
            >
              Error: {evaluation.error || "Query failed"}
            </span>
          )}

          {(!evaluation || evaluation.status === "idle") && (
            <span className="text-muted-foreground">Not tested yet</span>
          )}
        </div>
      </div>

      {/* Action Row */}
      <div className="pt-3 border-t border-border/70 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-xs gap-1 hover:text-foreground"
            onClick={() => onTestNow(monitor)}
          >
            {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Test Now
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onRunInExplore(monitor)}
          >
            Run in Explore
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onPinToDashboard(monitor)}
          >
            Pin to Dashboard
          </Button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            aria-label={`Edit ${monitor.name}`}
            title="Edit Monitor"
            onClick={() => onEdit(monitor)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  aria-label={`More actions for ${monitor.name}`}
                  title="More actions"
                />
              }
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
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
