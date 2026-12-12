import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Shield,
  Zap,
  Clock,
  ArrowRight,
  Activity,
  Bell,
  RefreshCw,
  Info,
  type LucideIcon,
} from "lucide-react";
import { useQueryEvents } from "@/lib/hooks";
import { errorMessage } from "@/lib/page-logic";
import { resolveStatTargetKey } from "@/lib/stat-panel-values";
import { cn } from "@/lib/utils";

/* -- Preset Alerts --------------------------------------------------------- */

interface PresetAlertRule {
  name: string;
  description: string;
  query: string;
  thresholdLabel: string;
  thresholdValue: number;
  unitSuffix: string;
  severity: "critical" | "warning";
  icon: LucideIcon;
}

const EMPTY_PARAMS: Record<string, { type?: string; value: unknown }> = {};

export const PRESET_ALERTS: readonly PresetAlertRule[] = [
  {
    name: "High Error Rate",
    description: "Detects when error event volume exceeds normal thresholds",
    query: 'from events | where level = "error" | summarize count()',
    thresholdLabel: "> 100/min",
    thresholdValue: 100,
    unitSuffix: "/min",
    severity: "critical",
    icon: Shield,
  },
  {
    name: "Payment Failures",
    description: "Monitors checkout payment failure events",
    query: 'from events | where event = "checkout_payment_failed" | summarize count()',
    thresholdLabel: "> 50/10min",
    thresholdValue: 50,
    unitSuffix: "/10min",
    severity: "critical",
    icon: Zap,
  },
  {
    name: "Slow Requests",
    description: "Flags requests exceeding 5 second response time",
    query: "from events | where duration_ms > 5000 | summarize count()",
    thresholdLabel: "> 10/min",
    thresholdValue: 10,
    unitSuffix: "/min",
    severity: "warning",
    icon: Clock,
  },
  {
    name: "Collector Drops",
    description: "Alerts when events are being dropped by the pipeline",
    query: 'from events | where outcome = "dropped" | summarize count()',
    thresholdLabel: "> 0",
    thresholdValue: 0,
    unitSuffix: "",
    severity: "critical",
    icon: Activity,
  },
];

export function extractAlertCount(rows: Record<string, unknown>[] | undefined): number {
  if (!rows || rows.length === 0) return 0;
  const firstRow = rows[0];
  const targetKey = resolveStatTargetKey(firstRow);
  const raw = targetKey ? firstRow[targetKey] : Object.values(firstRow)[0];
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

/* -- Page ------------------------------------------------------------------ */

export default function AlertsPage() {
  const highErrorQuery = useQueryEvents(PRESET_ALERTS[0].query, EMPTY_PARAMS, 1);
  const paymentFailureQuery = useQueryEvents(PRESET_ALERTS[1].query, EMPTY_PARAMS, 1);
  const slowRequestQuery = useQueryEvents(PRESET_ALERTS[2].query, EMPTY_PARAMS, 1);
  const collectorDropsQuery = useQueryEvents(PRESET_ALERTS[3].query, EMPTY_PARAMS, 1);

  const ruleQueries = [
    highErrorQuery,
    paymentFailureQuery,
    slowRequestQuery,
    collectorDropsQuery,
  ];

  const isRefreshing = ruleQueries.some((q) => q.isFetching);
  const lastCheckedAt = Math.max(0, ...ruleQueries.map((q) => q.dataUpdatedAt ?? 0));

  const handleRefreshChecks = () => {
    void Promise.all(ruleQueries.map((q) => q.refetch()));
  };

  return (
    <div className="space-y-6">
      {/* -- Header -------------------------------------------------------- */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Alerts</h1>
          <p className="text-sm text-muted-foreground mt-1">
            On-demand LQL threshold checks evaluated against live collector telemetry
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={handleRefreshChecks}
          className="text-xs gap-1.5 shrink-0"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} />
          Refresh Checks
        </Button>
      </div>

      {/* -- On-Demand Evaluation Notice Bar ------------------------------- */}
      <div
        role="status"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-card border border-border text-xs text-muted-foreground"
      >
        <div className="flex items-center gap-2.5">
          <Info className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="text-foreground/90">
            On-demand evaluation via live LQL queries. Background scheduling and notification
            routing are not enabled.
          </span>
        </div>
        {lastCheckedAt > 0 && (
          <span className="font-mono text-[11px] text-muted-foreground shrink-0">
            Last checked:{" "}
            {new Date(lastCheckedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </span>
        )}
      </div>

      {/* -- Suggested Rules ----------------------------------------------- */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-medium flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              Suggested Alert Rules
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Pre-built rules for common observability patterns
            </p>
          </div>
          <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground">
            {PRESET_ALERTS.length} rules
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {PRESET_ALERTS.map((alert, index) => {
            const Icon = alert.icon;
            const isCritical = alert.severity === "critical";
            const query = ruleQueries[index];
            const isChecking = query.isLoading || (query.isFetching && query.data === undefined);
            const count = extractAlertCount(query.data?.rows);
            const isBreached = !isChecking && !query.isError && count > alert.thresholdValue;

            let statusLabel: string;
            let statusClassName: string;
            if (isChecking) {
              statusLabel = "Checking…";
              statusClassName = "bg-muted/50 text-muted-foreground border-border";
            } else if (query.isError) {
              statusLabel = "Query failed";
              statusClassName = "bg-amber-500/15 text-amber-400 border-amber-500/30";
            } else if (isBreached) {
              statusLabel = `Breached · ${count.toLocaleString()}${alert.unitSuffix}`;
              statusClassName = "bg-red-500/15 text-red-400 border-red-500/30";
            } else {
              statusLabel = `OK · ${count.toLocaleString()}${alert.unitSuffix}`;
              statusClassName = "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
            }

            return (
              <Card
                key={alert.name}
                className="bg-card border-border hover:border-border/80 transition-all group"
              >
                <CardContent className="p-4 flex flex-col justify-between gap-3.5 h-full">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className={cn(
                          "h-8 w-8 rounded-md flex items-center justify-center shrink-0 mt-0.5 border",
                          isCritical
                            ? "bg-destructive/10 border-destructive/20"
                            : "bg-muted/60 border-border",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4",
                            isCritical ? "text-destructive" : "text-muted-foreground",
                          )}
                        />
                      </div>
                      <div>
                        <h3 className="text-sm font-medium block">{alert.name}</h3>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {alert.description}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className={cn("text-[11px] font-medium shrink-0", statusClassName)}
                    >
                      {statusLabel}
                    </Badge>
                  </div>

                  <div className="bg-background/60 rounded-md border border-border/60 px-3 py-2 overflow-x-auto">
                    <code className="text-xs font-mono text-foreground/85 whitespace-nowrap">
                      {alert.query}
                    </code>
                  </div>

                  {query.isError && (
                    <p role="alert" className="text-[11px] text-amber-400 font-mono">
                      {errorMessage(query.error, "Failed to evaluate LQL rule")}
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-0.5 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">Threshold:</span>
                      <span className="font-mono font-medium text-primary">
                        {alert.thresholdLabel}
                      </span>
                    </div>
                    <Link
                      to={`/explore?q=${encodeURIComponent(alert.query)}`}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:text-primary/80 transition-colors"
                    >
                      Open in Explore
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
