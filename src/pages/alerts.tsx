import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Loader2, Play, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CortexStatusBar } from "@/components/alerts/CortexStatusBar";
import { MonitorCard } from "@/components/alerts/MonitorCard";
import { MonitorEditorModal } from "@/components/alerts/MonitorEditorModal";
import {
  evaluateMonitor,
  formatThreshold,
  MAX_CONCURRENT_MONITOR_TESTS,
  runWithConcurrency,
  scopeMonitorQuery,
} from "@/lib/alerts-evaluator";
import { useAlertsStore } from "@/stores/alerts.store";
import { useAppStore } from "@/stores/app.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import type {
  AlertMonitor,
  AlertMonitorInput,
  MonitorEvaluationResult,
} from "@/types/alerts";

export default function AlertsPage() {
  const navigate = useNavigate();
  const cortexUrl = useAppStore((s) => s.cortexUrl);
  const activeDatabaseConnection = useAppStore((s) => s.activeDatabaseConnection);

  const {
    monitors,
    addMonitor,
    updateMonitor,
    duplicateMonitor,
    toggleMonitor,
    deleteMonitor,
    resetPresets,
  } = useAlertsStore();

  const addPanelToActiveDashboard = useDashboardStore(
    (s) => s.addPanelToActiveDashboard,
  );
  const getActiveDashboard = useDashboardStore((s) => s.getActiveDashboard);

  const [evaluations, setEvaluations] = useState<
    Record<string, MonitorEvaluationResult>
  >({});
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState<AlertMonitor | null>(null);

  const monitorRunSeqRef = useRef<Record<string, number>>({});

  const runSingleMonitor = useCallback(
    async (monitor: AlertMonitor): Promise<MonitorEvaluationResult> => {
      const nextSeq = (monitorRunSeqRef.current[monitor.id] ?? 0) + 1;
      monitorRunSeqRef.current[monitor.id] = nextSeq;

      setEvaluations((prev) => ({
        ...prev,
        [monitor.id]: {
          status: "running",
          value: prev[monitor.id]?.value ?? null,
          evaluatedAt: prev[monitor.id]?.evaluatedAt ?? null,
        },
      }));

      const result = await evaluateMonitor(
        monitor,
        activeDatabaseConnection || undefined,
      );

      if (monitorRunSeqRef.current[monitor.id] === nextSeq) {
        setEvaluations((prev) => ({
          ...prev,
          [monitor.id]: result,
        }));
      }

      return result;
    },
    [activeDatabaseConnection],
  );

  const handleTestAll = async () => {
    if (isTestingAll) return;
    const enabledMonitors = monitors.filter((m) => m.enabled);
    if (enabledMonitors.length === 0) {
      toast.info("No enabled monitors to test.");
      return;
    }

    setIsTestingAll(true);
    try {
      const results = await runWithConcurrency(
        enabledMonitors,
        MAX_CONCURRENT_MONITOR_TESTS,
        (monitor) => runSingleMonitor(monitor),
      );
      const breachingCount = results.filter((r) => r.status === "breaching").length;
      const errorCount = results.filter((r) => r.status === "error").length;

      if (errorCount > 0) {
        toast.warning(
          `Tested ${enabledMonitors.length} monitors: ${breachingCount} breaching, ${errorCount} failed.`,
        );
      } else if (breachingCount > 0) {
        toast.warning(
          `Tested ${enabledMonitors.length} monitors: ${breachingCount} breaching.`,
        );
      } else {
        toast.success(`All ${enabledMonitors.length} monitors evaluated OK.`);
      }
    } finally {
      setIsTestingAll(false);
    }
  };

  const handleRunInExplore = (monitor: AlertMonitor) => {
    const { query: scopedQuery } = scopeMonitorQuery(monitor.query, monitor.window);
    navigate(`/explore?q=${encodeURIComponent(scopedQuery)}`);
  };

  const handlePinToDashboard = (monitor: AlertMonitor) => {
    const activeDashboard = getActiveDashboard();
    const { query: scopedQuery } = scopeMonitorQuery(monitor.query, monitor.window);
    const thresholdColor =
      monitor.severity === "critical" ? "#FF5C7A" : "#F59E0B";

    addPanelToActiveDashboard({
      title: monitor.name,
      description:
        monitor.description ||
        `Alert threshold: ${formatThreshold(monitor.operator, monitor.threshold, monitor.window)}`,
      type: "stat",
      query: scopedQuery,
      position: { x: 0, y: 100, w: 4, h: 3 },
      visualization: {
        unit: "count",
        thresholds: [
          {
            value: monitor.threshold,
            color: thresholdColor,
            label: formatThreshold(
              monitor.operator,
              monitor.threshold,
              monitor.window,
            ),
          },
        ],
      },
    });

    toast.success(
      `Pinned "${monitor.name}" to ${activeDashboard?.title || "active dashboard"}`,
    );
  };

  const handleOpenCreate = () => {
    setEditingMonitor(null);
    setEditorOpen(true);
  };

  const handleOpenEdit = (monitor: AlertMonitor) => {
    setEditingMonitor(monitor);
    setEditorOpen(true);
  };

  const handleSaveMonitor = (
    values: AlertMonitorInput,
    editingId: string | null,
  ) => {
    if (editingId) {
      updateMonitor(editingId, values);
      toast.success(`Updated monitor "${values.name}"`);
    } else {
      addMonitor(values);
      toast.success(`Created monitor "${values.name}"`);
    }
  };

  const handleDuplicateMonitor = (monitor: AlertMonitor) => {
    duplicateMonitor(monitor.id);
    toast.success(`Duplicated "${monitor.name}"`);
  };

  const handleToggleMonitor = (monitor: AlertMonitor) => {
    toggleMonitor(monitor.id);
    toast.info(
      monitor.enabled
        ? `Paused "${monitor.name}"`
        : `Enabled "${monitor.name}"`,
    );
  };

  const handleDeleteMonitor = (monitor: AlertMonitor) => {
    deleteMonitor(monitor.id);
    setEvaluations((prev) => {
      const next = { ...prev };
      delete next[monitor.id];
      return next;
    });
    toast.success(`Deleted monitor "${monitor.name}"`);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">Alerts</h1>
            <Badge
              variant="outline"
              className="rounded-full text-xs font-medium px-2.5 py-0.5 bg-muted/40 text-muted-foreground border-border"
              title="Monitors are stored in this browser and evaluated on demand; closing this tab stops local checks."
            >
              Local Mode
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Test LQL alert rules live against Collector telemetry. Evaluated on
            demand in your active browser session.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 px-3.5 text-xs gap-1.5 hover:text-foreground"
            onClick={() => {
              void handleTestAll();
            }}
          >
            {isTestingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {isTestingAll ? "Testing..." : "Test All"}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-9 px-3.5 text-xs gap-1.5"
            onClick={handleOpenCreate}
          >
            <Plus className="h-3.5 w-3.5" />
            New Monitor
          </Button>
        </div>
      </header>

      {/* Live Cortex Status Bar */}
      <CortexStatusBar cortexUrl={cortexUrl} />

      {/* LQL Monitors Grid */}
      <section aria-label="LQL Monitors">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              LQL Monitors
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Pre-built and custom rules for live observability checks
            </p>
          </div>
          <Badge
            variant="outline"
            className="text-xs font-mono text-muted-foreground bg-card"
          >
            {monitors.length} {monitors.length === 1 ? "monitor" : "monitors"}
          </Badge>
        </div>

        {monitors.length === 0 ? (
          <Card className="bg-card border-border">
            <CardContent className="p-8 text-center space-y-3">
              <p className="text-sm font-medium text-foreground">
                No LQL monitors configured
              </p>
              <p className="text-xs text-muted-foreground">
                Create a custom monitor or restore the four starter presets.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  className="text-xs gap-1.5"
                  onClick={handleOpenCreate}
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Monitor
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs gap-1.5"
                  onClick={() => {
                    resetPresets();
                    toast.success("Restored starter LQL monitors");
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore Presets
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {monitors.map((monitor) => (
              <MonitorCard
                key={monitor.id}
                monitor={monitor}
                evaluation={evaluations[monitor.id]}
                onTestNow={(m) => {
                  void runSingleMonitor(m);
                }}
                onRunInExplore={handleRunInExplore}
                onPinToDashboard={handlePinToDashboard}
                onEdit={handleOpenEdit}
                onDuplicate={handleDuplicateMonitor}
                onToggle={handleToggleMonitor}
                onDelete={handleDeleteMonitor}
              />
            ))}
          </div>
        )}
      </section>

      {/* Create / Edit Monitor Modal */}
      <MonitorEditorModal
        open={editorOpen}
        monitor={editingMonitor}
        onOpenChange={setEditorOpen}
        onSave={handleSaveMonitor}
      />
    </div>
  );
}
