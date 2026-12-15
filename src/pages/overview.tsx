import { useMemo } from "react";
import { useCollectorHealth, useTopServices, useTopErrors, useErrorSummary, useEventsOverTime } from "@/lib/hooks";
import { formatMetricValue } from "@/lib/format";
import { errorMessage, isSinkHealthy, sinkStatus } from "@/lib/page-logic";
import { ErrorRecoveryActions } from "@/components/common/error-recovery-actions";
import { getTimeRangeBin, getTimeRangeLabel } from "@/lib/time-range";
import { useAppStore } from "@/stores/app.store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { LiveStatus } from "@/components/ui/live-status";
import { AsyncStateCard } from "@/components/ui/async-state-card";
import { cn } from "@/lib/utils";
import {
  Activity,
  AlertTriangle,
  CheckCircle,
  Zap,
  BarChart3,
  Server,
  Wifi,
  WifiOff,
  TrendingUp,
  Clock,
  Shield,
} from "lucide-react";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

/* -- Brand Colors (recharts fill props) ------------------------------------ */

const BRAND = {
  primary: "var(--primary)",
  accent: "var(--accent)",
  destructive: "var(--destructive)",
  muted: "var(--warning)",
} as const;

const AXIS_TICK = { fontSize: 10, fill: "var(--muted-foreground)" } as const;
const TIMELINE_TOOLTIP_CURSOR = {
  stroke: BRAND.primary,
  strokeWidth: 1,
  strokeDasharray: "4 4",
} as const;
const TIMELINE_ACTIVE_DOT = {
  r: 4,
  fill: BRAND.primary,
  stroke: "var(--background)",
  strokeWidth: 2,
} as const;
const BAR_TOOLTIP_CURSOR = { fill: "hsl(var(--muted))", opacity: 0.3 } as const;
const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];

/* -- Skeletons ------------------------------------------------------------- */

function StatSkeleton() {
  return (
    <Card className="bg-card border-border relative overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="h-3 w-24 bg-muted/60 rounded animate-pulse" />
        <div className="h-4 w-4 bg-muted/60 rounded animate-pulse" />
      </CardHeader>
      <CardContent>
        <div className="h-9 w-20 bg-muted/60 rounded animate-pulse" />
        <div className="h-3 w-16 bg-muted/40 rounded animate-pulse mt-2" />
      </CardContent>
    </Card>
  );
}

function ChartSkeleton({ label = "Loading chart..." }: { label?: string }) {
  const heights = [36, 64, 42, 78, 55, 88, 48, 70];
  return (
    <Card className="bg-card border-border">
      <CardHeader>
        <div aria-hidden="true" className="h-4 w-32 bg-muted/60 rounded animate-pulse" />
      </CardHeader>
      <CardContent>
        <LiveStatus busy className="h-[220px] flex items-end gap-2 px-4">
          <span className="sr-only">{label}</span>
          {heights.map((height, i) => (
            <div
              key={i}
              aria-hidden="true"
              className="flex-1 bg-muted/40 rounded-t animate-pulse"
              style={{ height: `${height}%` }}
            />
          ))}
        </LiveStatus>
      </CardContent>
    </Card>
  );
}

/* -- Stat Card ------------------------------------------------------------- */

function StatCard({
  label,
  value,
  icon: Icon,
  color,
  sub,
}: {
  label: string;
  value: string;
  icon: typeof Activity;
  color: keyof typeof BRAND;
  sub?: string;
}) {
  const colorText: Record<string, string> = {
    primary: "text-primary",
    accent: "text-accent",
    destructive: "text-destructive",
    muted: "text-warning",
  };

  return (
    <Card className="bg-card border-border relative overflow-hidden group hover:border-border/60 transition-colors">
      <CardHeader className="flex flex-row items-center justify-between pb-1">
        <CardTitle as="h2" className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
          {label}
        </CardTitle>
        <Icon className={cn("h-4 w-4 opacity-70", colorText[color])} />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold font-mono tracking-tight">{value}</div>
        {sub && <p className="text-[11px] text-muted-foreground mt-1">{sub}</p>}
      </CardContent>
      <div
        className="absolute -right-4 -bottom-4 h-20 w-20 rounded-full opacity-[0.04]"
        style={{ backgroundColor: BRAND[color] }}
      />
    </Card>
  );
}

/* -- Chart Tooltip --------------------------------------------------------- */

interface TooltipPayloadEntry {
  color?: string;
  value?: number;
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: TooltipPayloadEntry[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 shadow-lg text-xs">
      <p className="font-medium text-foreground mb-1">{label}</p>
      {payload.map((entry, i) => (
        <p key={i} className="text-muted-foreground">
          <span className="font-mono" style={{ color: entry.color }}>{entry.value}</span> events
        </p>
      ))}
    </div>
  );
}

/* -- Page ------------------------------------------------------------------ */

export default function OverviewPage() {
  const timeRange = useAppStore((s) => s.timeRange);
  const timeRangeLabel = getTimeRangeLabel(timeRange);
  const binIntervalLabel = getTimeRangeBin(timeRange);

  const health = useCollectorHealth();
  const services = useTopServices(8, timeRange);
  const errors = useTopErrors(8, timeRange);
  const errorSummary = useErrorSummary();
  const eventsOverTime = useEventsOverTime(timeRange);

  const totalEvents = health.data?.events_ingested;
  const accepted = health.data?.events_accepted;
  const queueDepth = health.data?.queue_depth;
  const dlqSize = health.data?.dlq_size;
  const isConnected = !!health.data;
  const status = health.data?.status ?? "unknown";

  const errorSummaryRow = errorSummary.data?.rows?.[0];
  const parsedErrorCount = errorSummaryRow
    ? Number(errorSummaryRow.event_count ?? errorSummaryRow.error_count ?? errorSummaryRow.count)
    : errorSummary.data
      ? 0
      : null;
  const errorCount =
    !errorSummary.isError && parsedErrorCount != null && Number.isFinite(parsedErrorCount)
      ? parsedErrorCount
      : null;

  const errorRate =
    isConnected && totalEvents != null && totalEvents > 0 && errorCount != null
      ? ((errorCount / totalEvents) * 100).toFixed(1)
      : null;

  const errorRateSub = errorSummary.isError
    ? "Error summary unavailable"
    : errorCount != null
      ? `${errorCount.toLocaleString()} error event${errorCount === 1 ? "" : "s"}`
      : undefined;

  const queueModeLabel = health.data?.queue_mode
    ? `${health.data.queue_mode.charAt(0).toUpperCase()}${health.data.queue_mode.slice(1)} mode`
    : null;

  const showQueueDepth = queueDepth != null || dlqSize == null;
  const queueCardLabel = showQueueDepth ? "Queue Depth" : "DLQ Size";
  const queueCardValue = showQueueDepth
    ? formatMetricValue(queueDepth, "\u2014")
    : formatMetricValue(dlqSize, "\u2014");
  const queueCardSub = showQueueDepth
    ? queueDepth != null
      ? [
          queueModeLabel,
          dlqSize != null
            ? `DLQ: ${formatMetricValue(dlqSize)}`
            : "DLQ not reported",
        ]
          .filter(Boolean)
          .join(" \u00b7 ")
      : isConnected
        ? "DLQ not reported"
        : "Unavailable"
    : dlqSize != null && dlqSize > 0
      ? "Items awaiting retry"
      : "Queue empty";

  const statusLabel = status === "ok" ? "Healthy" : status;
  const collectorSub = health.data?.uptime
    ? `${statusLabel} \u00b7 Uptime ${health.data.uptime}`
    : statusLabel;

  const errorChartData = useMemo(
    () =>
      (errors.data?.rows ?? []).map((r) => {
        // `error.type` is canonical; `error_type` supports older grouped LQL responses.
        const nestedError = r.error && typeof r.error === "object"
          ? (r.error as Record<string, unknown>).type
          : undefined;
        const errorType = r["error.type"] ?? nestedError ?? r.error_type;
        return {
          name: String(errorType || r.event_name || r.error_code || "unknown"),
          count: Number(r.event_count ?? r.count ?? 0),
        };
      }),
    [errors.data?.rows],
  );

  const serviceChartData = useMemo(
    () =>
      (services.data?.rows ?? []).map((r) => ({
        name: String(r.service || "unknown"),
        count: Number(r.event_count || r.count || 0),
      })),
    [services.data?.rows],
  );

  const timelineData = useMemo(
    () =>
      (eventsOverTime.data?.rows ?? []).map((r) => ({
        time: String(r.bin || r.bucket || r.time || ""),
        count: Number(r.event_count || r.count || 0),
      })),
    [eventsOverTime.data?.rows],
  );

  return (
    <div className="space-y-6">
      {/* -- Header -------------------------------------------------------- */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Mission control -- system health at a glance
          </p>
        </div>
        <LiveStatus busy={health.isLoading} className="flex items-center gap-2">
          {isConnected ? (
            <>
              <Wifi aria-hidden="true" className="h-4 w-4 text-primary" />
              <Badge variant="outline" className="text-[10px] border-primary/30 text-primary">
                Connected
              </Badge>
            </>
          ) : health.isLoading ? (
            <>
              <div aria-hidden="true" className="h-6 w-20 bg-muted/60 rounded animate-pulse" />
              <span className="sr-only">Checking collector connection...</span>
            </>
          ) : (
            <>
              <WifiOff aria-hidden="true" className="h-4 w-4 text-destructive" />
              <Badge variant="destructive" className="text-[10px]">
                Disconnected
              </Badge>
            </>
          )}
        </LiveStatus>
      </div>

      {/* -- Stat Cards ---------------------------------------------------- */}
      {health.isLoading ? (
        <LiveStatus busy className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <span className="sr-only">Loading system metrics...</span>
          {Array.from({ length: 4 }).map((_, i) => (
            <StatSkeleton key={i} />
          ))}
        </LiveStatus>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="Events Ingested"
            value={formatMetricValue(totalEvents, "\u2014")}
            icon={BarChart3}
            color="primary"
            sub={accepted != null ? `${formatMetricValue(accepted)} accepted` : "\u2014"}
          />
          <StatCard
            label="Error Rate"
            value={errorRate != null ? `${errorRate}%` : "\u2014"}
            icon={AlertTriangle}
            color="destructive"
            sub={errorRateSub}
          />
          <StatCard
            label={queueCardLabel}
            value={queueCardValue}
            icon={Zap}
            color="muted"
            sub={queueCardSub}
          />
          <StatCard
            label="Collector"
            value={health.data?.version || "\u2014"}
            icon={Server}
            color="accent"
            sub={collectorSub}
          />
        </div>
      )}

      {/* -- Event Timeline ------------------------------------------------ */}
      {eventsOverTime.isError ? (
        <AsyncStateCard
          state="error"
          layout="horizontal"
          icon={<AlertTriangle className="h-5 w-5 text-destructive shrink-0" />}
          title="Failed to load event volume"
          description={errorMessage(eventsOverTime.error)}
          action={<ErrorRecoveryActions onRetry={() => void eventsOverTime.refetch?.()} className="sm:ml-auto" />}
          className="border-destructive/30 border-l-2 border-l-destructive bg-destructive/[0.05]"
          contentClassName="flex-wrap sm:flex-nowrap"
          titleClassName="font-medium text-destructive"
          descriptionClassName="mt-0.5"
        />
      ) : eventsOverTime.isLoading ? (
        <ChartSkeleton label="Loading event volume..." />
      ) : timelineData.length > 0 ? (
        <Card className="bg-card border-border">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle as="h2" className="text-sm font-medium flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                Event Volume ({timeRangeLabel})
              </CardTitle>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Clock className="h-3 w-3" />
                {binIntervalLabel} intervals
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={timelineData}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="currentColor"
                  className="text-border/50"
                />
                <XAxis
                  dataKey="time"
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ChartTooltip />} cursor={TIMELINE_TOOLTIP_CURSOR} />
                <Line
                  type="monotone"
                  dataKey="count"
                  stroke={BRAND.primary}
                  strokeWidth={2}
                  dot={false}
                  activeDot={TIMELINE_ACTIVE_DOT}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      ) : null}

      {/* -- Charts -------------------------------------------------------- */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {errors.isLoading ? (
          <ChartSkeleton />
        ) : (
          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle as="h2" className="text-sm font-medium flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-destructive" />
                  Top Error Events
                </CardTitle>
                <Badge variant="outline" className="text-[10px] text-destructive border-destructive/30">
                  {errorChartData.length} types
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {errors.isError ? (
                <AsyncStateCard
                  variant="inline"
                  state="error"
                  icon={<AlertTriangle className="h-8 w-8 text-destructive opacity-60" />}
                  title="Failed to load error events"
                  description={errorMessage(errors.error)}
                  action={<ErrorRecoveryActions onRetry={() => void errors.refetch?.()} className="mt-2" />}
                  className="h-[220px] gap-2"
                  titleClassName="font-medium text-destructive"
                />
              ) : errorChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={errorChartData} barSize={24}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="currentColor"
                      className="text-border/50"
                    />
                    <XAxis
                      dataKey="name"
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<ChartTooltip />} cursor={BAR_TOOLTIP_CURSOR} />
                    <Bar dataKey="count" fill={BRAND.destructive} radius={BAR_RADIUS} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-[220px]">
                  <CheckCircle className="h-8 w-8 text-primary opacity-30 mb-2" />
                  <p className="text-sm text-muted-foreground">No errors detected</p>
                  <p className="text-xs text-muted-foreground">All systems nominal</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {services.isLoading ? (
          <ChartSkeleton />
        ) : (
          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle as="h2" className="text-sm font-medium flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" />
                  Top Services
                </CardTitle>
                <Badge variant="outline" className="text-[10px] text-primary border-primary/30">
                  {serviceChartData.length} active
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {services.isError ? (
                <AsyncStateCard
                  variant="inline"
                  state="error"
                  icon={<AlertTriangle className="h-8 w-8 text-destructive opacity-60" />}
                  title="Failed to load services"
                  description={errorMessage(services.error)}
                  action={<ErrorRecoveryActions onRetry={() => void services.refetch?.()} className="mt-2" />}
                  className="h-[220px] gap-2"
                  titleClassName="font-medium text-destructive"
                />
              ) : serviceChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={serviceChartData} barSize={24}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="currentColor"
                      className="text-border/50"
                    />
                    <XAxis
                      dataKey="name"
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<ChartTooltip />} cursor={BAR_TOOLTIP_CURSOR} />
                    <Bar dataKey="count" fill={BRAND.primary} radius={BAR_RADIUS} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-[220px]">
                  <Activity className="h-8 w-8 text-muted-foreground opacity-20 mb-2" />
                  <p className="text-sm text-muted-foreground">No services detected yet</p>
                  <p className="text-xs text-muted-foreground">Events will appear here once services start sending data</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* -- Sink Health ---------------------------------------------------- */}
      {health.data?.sinks && health.data.sinks.length > 0 && (
        <Card className="bg-card border-border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle as="h2" className="text-sm font-medium flex items-center gap-2">
                <Shield className="h-4 w-4 text-accent" />
                Sink Health
              </CardTitle>
              <Badge variant="outline" className="text-[10px]">
                {health.data.sinks.length} sink{health.data.sinks.length !== 1 ? "s" : ""}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {health.data.sinks.map((sink) => {
                const status = sinkStatus(sink);
                const isHealthy = isSinkHealthy(sink);
                const statusLabel = isHealthy
                  ? "Healthy"
                  : status.charAt(0).toUpperCase() + status.slice(1);
                return (
                  <div
                    key={sink.name}
                    className={cn(
                      "rounded-lg border p-4 space-y-2",
                      isHealthy
                        ? "border-primary/20 bg-primary/[0.03]"
                        : "border-destructive/20 bg-destructive/[0.03]",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium truncate">{sink.name}</span>
                      <div className={cn(
                        "h-2 w-2 rounded-full",
                        isHealthy ? "bg-primary" : "bg-destructive animate-pulse",
                      )} />
                    </div>
                    <div className="text-lg font-bold font-mono">
                      {formatMetricValue(sink.events_written, "\u2014")}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      <span className={isHealthy ? "text-primary" : "text-destructive font-medium"}>
                        {statusLabel}
                      </span>
                      {(sink.errors ?? 0) > 0 && (
                        <span className="ml-2 text-destructive font-medium">
                          {formatMetricValue(sink.errors, "0")} errors
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* -- Error State ---------------------------------------------------- */}
      {health.error && (
        <AsyncStateCard
          state="error"
          layout="horizontal"
          icon={<AlertTriangle className="h-5 w-5 text-destructive shrink-0" />}
          title="Cannot connect to collector"
          description={`${errorMessage(health.error)} \u2014 check your collector URL in Settings`}
          action={<ErrorRecoveryActions onRetry={() => void health.refetch?.()} className="sm:ml-auto" />}
          className="border-destructive/30 border-l-2 border-l-destructive bg-destructive/[0.05]"
          contentClassName="flex-wrap sm:flex-nowrap"
          titleClassName="font-medium text-destructive"
          descriptionClassName="mt-0.5"
        />
      )}
    </div>
  );
}
