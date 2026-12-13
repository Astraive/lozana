import { useEffect, useState } from "react";
import { useCollectorHealth } from "@/lib/hooks";
import { listDatabaseConnections } from "@/lib/api/events";
import { isAbortError } from "@/lib/api/errors";
import { errorMessage, isSinkHealthy } from "@/lib/page-logic";
import { useAppStore } from "@/stores/app.store";
import { LiveTailView } from "@/components/live/LiveTailView";
import { ErrorRecoveryActions } from "@/components/common/error-recovery-actions";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { formatMetricValue } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Database,
  ArrowDownToLine,
  ShieldCheck,
  ShieldX,
  Trash2,
  Activity,
  Radio,
  AlertTriangle,
} from "lucide-react";

export default function CollectorPage() {
  const [activeTab, setActiveTab] = useState<"health" | "livetail">("livetail");
  const health = useCollectorHealth();
  const d = health.data;
  const app = useAppStore();
  const [connections, setConnections] = useState<{ name: string; backend: string; health: string; primary: boolean }[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [connectionsError, setConnectionsError] = useState<unknown>(null);
  const [connectionsRetry, setConnectionsRetry] = useState(0);
  const requestKey = JSON.stringify([
    app.collectorUrl,
    app.activeCollector,
    app.activeEnvironment,
    connectionsRetry,
  ]);
  const [previousRequestKey, setPreviousRequestKey] = useState(requestKey);
  if (previousRequestKey !== requestKey) {
    setPreviousRequestKey(requestKey);
    setConnectionsLoading(true);
    setConnectionsError(null);
  }
  useEffect(() => {
    const controller = new AbortController();
    listDatabaseConnections(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setConnections(result);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setConnectionsError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setConnectionsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [requestKey]);
  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">Collector & Live Tail</h1>
              {d?.status && (
                <Badge
                  variant="outline"
                  className={`text-[10px] uppercase font-mono ${
                    d.status === "ok"
                      ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                      : "text-amber-400 border-amber-500/30"
                  }`}
                >
                  {d.status}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Real-time NDJSON event streaming console, pipeline throughput, and sink metrics
            </p>
          </div>
        </div>

        {/* View Switcher */}
        <div className="flex items-center gap-1 bg-muted p-0.5 rounded-md">
          <button
            onClick={() => setActiveTab("livetail")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded font-medium transition-colors ${
              activeTab === "livetail" ? "bg-background shadow text-foreground" : "text-muted-foreground"
            }`}
          >
            <Radio className="h-3.5 w-3.5 text-emerald-400 animate-pulse" />
            <span>Live Tail Stream</span>
          </button>
          <button
            onClick={() => setActiveTab("health")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded font-medium transition-colors ${
              activeTab === "health" ? "bg-background shadow text-foreground" : "text-muted-foreground"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Pipeline & Sinks</span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === "livetail" ? (
        <LiveTailView />
      ) : (
        <div className="space-y-6">
          {health.isError && (
            <div
              role="alert"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-destructive/30 border-l-2 border-l-destructive bg-destructive/[0.05] p-4"
            >
              <div className="flex items-start sm:items-center gap-3">
                <AlertTriangle className="h-5 w-5 text-destructive shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <p className="text-sm font-medium text-destructive">Failed to load collector health</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{errorMessage(health.error)}</p>
                </div>
              </div>
              <ErrorRecoveryActions onRetry={() => void health.refetch?.()} />
            </div>
          )}

          {/* Health Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card className="bg-card border-border">
              <CardContent className="p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  <ArrowDownToLine className="h-3.5 w-3.5 text-primary" />
                  Events Ingested
                </span>
                <div className="text-2xl font-bold font-mono text-foreground">
                  {formatMetricValue(d?.events_ingested, "—")}
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardContent className="p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Accepted
                </span>
                <div className="text-2xl font-bold font-mono text-emerald-400">
                  {formatMetricValue(d?.events_accepted, "—")}
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardContent className="p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  <ShieldX className="h-3.5 w-3.5 text-amber-400" />
                  Quarantined
                </span>
                <div className="text-2xl font-bold font-mono text-amber-400">
                  {formatMetricValue(d?.events_quarantined, "—")}
                </div>
                {d && d.events_quarantined == null && (
                  <p className="text-[11px] text-muted-foreground">Not reported by collector</p>
                )}
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardContent className="p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  <Trash2 className="h-3.5 w-3.5 text-red-400" />
                  DLQ Size
                </span>
                <div className="text-2xl font-bold font-mono text-red-400">
                  {formatMetricValue(d?.dlq_size, "—")}
                </div>
                {d && d.dlq_size == null && (
                  <p className="text-[11px] text-muted-foreground">
                    {d.queue_depth != null
                      ? `Not reported · Queue depth ${formatMetricValue(d.queue_depth)}`
                      : "Not reported by collector"}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Sinks Table */}
          <Card className="bg-card border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle as="h2" className="text-sm font-semibold flex items-center gap-2">
                <Database className="h-4 w-4 text-primary" />
                Active Storage Sinks
              </CardTitle>
              <CardDescription className="text-xs">
                Collector-managed database connections (DuckDB, PostgreSQL, ClickHouse)
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-1">
              {!d?.sinks || d.sinks.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  Default DuckDB local sink active.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="border-b border-border/70">
                      <TableHead className="text-xs">Sink Name</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-xs text-right">Events Written</TableHead>
                      <TableHead className="text-xs text-right">Error Count</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.sinks.map((sink, idx) => {
                      const healthy = isSinkHealthy(sink);
                      return (
                        <TableRow key={idx} className="border-b border-border/40 text-xs">
                          <TableCell className="font-mono font-semibold">{sink.name}</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-mono capitalize ${
                                healthy
                                  ? "text-emerald-400 border-emerald-500/30"
                                  : "text-amber-400 border-amber-500/30"
                              }`}
                            >
                              {sink.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {formatMetricValue(sink.events_written, "\u2014")}
                          </TableCell>
                          <TableCell className="text-right font-mono text-red-400">
                            {formatMetricValue(sink.errors, "\u2014")}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <Card className="bg-card border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle as="h2" className="text-sm font-semibold">Database Connections</CardTitle>
              <CardDescription className="text-xs">Sanitized Collector connection health</CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-1">
              {connectionsLoading ? (
                <p role="status" className="py-4 text-center text-xs text-muted-foreground">
                  Loading configured connections…
                </p>
              ) : connectionsError ? (
                <div role="alert" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-destructive">Failed to load database connections</p>
                    <p className="text-xs text-muted-foreground">{errorMessage(connectionsError)}</p>
                  </div>
                  <ErrorRecoveryActions onRetry={() => setConnectionsRetry((retry) => retry + 1)} />
                </div>
              ) : connections.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">No configured connections.</p>
              ) : (
                <div className="space-y-2">
                  {connections.map((connection) => (
                    <div key={connection.name} className="flex items-center justify-between rounded border border-border/60 px-3 py-2 text-xs">
                      <span className="font-mono">{connection.name} <span className="text-muted-foreground">({connection.backend})</span></span>
                      <Badge variant={connection.health === "healthy" ? "default" : "secondary"}>{connection.primary ? "primary · " : ""}{connection.health}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
