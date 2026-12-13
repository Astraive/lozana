import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Play, Plus, RotateCcw, Settings } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  CortexStatusBar,
  type CortexHealthState,
} from "@/components/alerts/CortexStatusBar";
import { FiringHistoryTab } from "@/components/alerts/FiringHistoryTab";
import { MonitorCard } from "@/components/alerts/MonitorCard";
import { MonitorDetailDrawer } from "@/components/alerts/MonitorDetailDrawer";
import { MonitorEditorModal } from "@/components/alerts/MonitorEditorModal";
import { NotificationChannelsTab } from "@/components/alerts/NotificationChannelsTab";
import {
  evaluateMonitor,
  formatThreshold,
  MAX_CONCURRENT_MONITOR_TESTS,
  runWithConcurrency,
  scopeMonitorQuery,
} from "@/lib/alerts-evaluator";
import {
  subscribeCortexAlerts,
  testCortexMonitor,
} from "@/lib/api/cortex-alerts";
import { cn } from "@/lib/utils";
import { useAlertsStore } from "@/stores/alerts.store";
import { useAppStore } from "@/stores/app.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import type {
  AlertMonitor,
  AlertMonitorInput,
  MonitorEvaluationResult,
} from "@/types/alerts";

type AlertsTab = "monitors" | "history" | "channels";

export default function AlertsPage() {
  const navigate = useNavigate();
  const cortexUrl = useAppStore((s) => s.cortexUrl);
  const activeDatabaseConnection = useAppStore((s) => s.activeDatabaseConnection);

  const {
    monitors,
    channels,
    history,
    cortexSynced,
    syncFromCortex,
    setOfflineFallback,
    applyWebSocketUpdate,
    addMonitor,
    updateMonitor,
    duplicateMonitor,
    toggleMonitor,
    deleteMonitor,
    silenceMonitor,
    unsilenceMonitor,
    resetPresets,
    addChannel,
    updateChannel,
    deleteChannel,
    testChannel,
  } = useAlertsStore();

  const addPanelToActiveDashboard = useDashboardStore(
    (s) => s.addPanelToActiveDashboard,
  );
  const getActiveDashboard = useDashboardStore((s) => s.getActiveDashboard);

  const [activeTab, setActiveTab] = useState<AlertsTab>("monitors");
  const [cortexHealth, setCortexHealth] = useState<CortexHealthState>({
    status: "checking",
  });
  const [evaluations, setEvaluations] = useState<
    Record<string, MonitorEvaluationResult>
  >({});
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState<AlertMonitor | null>(null);
  const [selectedMonitorId, setSelectedMonitorId] = useState<string | null>(null);
  const [drawerDismissed, setDrawerDismissed] = useState(false);

  const monitorRunSeqRef = useRef<Record<string, number>>({});

  // Sync with Cortex when health check succeeds; fallback when offline
  const handleCortexStatusChange = useCallback(
    (health: CortexHealthState) => {
      setCortexHealth(health);
      if (health.status === "connected") {
        void syncFromCortex();
      } else if (health.status === "offline") {
        setOfflineFallback();
      }
    },
    [syncFromCortex, setOfflineFallback],
  );

  // Subscribe to Cortex /ws alert_update stream when connected
  useEffect(() => {
    if (!cortexSynced) return;
    const unsubscribe = subscribeCortexAlerts((msg) => {
      applyWebSocketUpdate(msg);
    });
    return () => {
      unsubscribe();
    };
  }, [cortexSynced, cortexUrl, applyWebSocketUpdate]);

  // Derived active selected monitor for the right-hand drawer
  const selectedMonitor: AlertMonitor | null = (() => {
    if (drawerDismissed || monitors.length === 0) return null;
    if (selectedMonitorId) {
      const found = monitors.find((m) => m.id === selectedMonitorId);
      if (found) return found;
    }
    const firing = monitors.find((m) => m.state === "firing");
    return firing ?? monitors[0] ?? null;
  })();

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

      let result: MonitorEvaluationResult;
      if (cortexSynced) {
        try {
          const res = await testCortexMonitor(monitor.id, false);
          const ev = res.evaluation;
          result = {
            status:
              ev.state === "error"
                ? "error"
                : ev.state === "firing"
                  ? "breaching"
                  : "ok",
            value: ev.value,
            evaluatedAt: ev.evaluatedAt,
            durationMs: ev.durationMs,
            error: ev.error,
          };
        } catch (err: unknown) {
          result = {
            status: "error",
            value: null,
            evaluatedAt: new Date().toISOString(),
            error: err instanceof Error ? err.message : "Test evaluation failed",
          };
        }
      } else {
        result = await evaluateMonitor(
          monitor,
          activeDatabaseConnection || undefined,
        );
      }

      if (monitorRunSeqRef.current[monitor.id] === nextSeq) {
        setEvaluations((prev) => ({
          ...prev,
          [monitor.id]: result,
        }));
      }

      return result;
    },
    [activeDatabaseConnection, cortexSynced],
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
      const breachingCount = results.filter(
        (r) => r.status === "breaching",
      ).length;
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
      void updateMonitor(editingId, values)
        .then(() => toast.success(`Updated monitor "${values.name}"`))
        .catch((err: unknown) =>
          toast.error(
            err instanceof Error ? err.message : "Failed to update monitor",
          ),
        );
    } else {
      void addMonitor(values)
        .then((created) => {
          setSelectedMonitorId(created.id);
          setDrawerDismissed(false);
          toast.success(`Created monitor "${values.name}"`);
        })
        .catch((err: unknown) =>
          toast.error(
            err instanceof Error ? err.message : "Failed to create monitor",
          ),
        );
    }
  };

  const handleDuplicateMonitor = (monitor: AlertMonitor) => {
    void duplicateMonitor(monitor.id)
      .then(() => toast.success(`Duplicated "${monitor.name}"`))
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Failed to duplicate monitor",
        ),
      );
  };

  const handleToggleMonitor = (monitor: AlertMonitor) => {
    void toggleMonitor(monitor.id)
      .then(() =>
        toast.info(
          monitor.enabled
            ? `Paused "${monitor.name}"`
            : `Enabled "${monitor.name}"`,
        ),
      )
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Failed to toggle monitor",
        ),
      );
  };

  const handleDeleteMonitor = (monitor: AlertMonitor) => {
    void deleteMonitor(monitor.id)
      .then(() => {
        setEvaluations((prev) => {
          const next = { ...prev };
          delete next[monitor.id];
          return next;
        });
        if (selectedMonitorId === monitor.id) {
          setSelectedMonitorId(null);
        }
        toast.success(`Deleted monitor "${monitor.name}"`);
      })
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Failed to delete monitor",
        ),
      );
  };

  const handleSilenceMonitor = (
    monitor: AlertMonitor,
    durationMinutes = 60,
  ) => {
    void silenceMonitor(monitor.id, durationMinutes)
      .then(() =>
        toast.success(
          `Silenced "${monitor.name}" for ${durationMinutes >= 60 ? `${durationMinutes / 60}h` : `${durationMinutes}m`}`,
        ),
      )
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Failed to silence monitor",
        ),
      );
  };

  const handleUnsilenceMonitor = (monitor: AlertMonitor) => {
    void unsilenceMonitor(monitor.id)
      .then(() => toast.info(`Removed silence on "${monitor.name}"`))
      .catch((err: unknown) =>
        toast.error(
          err instanceof Error ? err.message : "Failed to unsilence monitor",
        ),
      );
  };

  const isConnected = cortexHealth.status === "connected" && cortexSynced;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">Alerts</h1>
            {isConnected ? (
              <Badge
                variant="outline"
                className="rounded-full text-xs font-medium px-2.5 py-0.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1.5"
                title="Monitors are persisted and evaluated continuously on schedule by Cortex."
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                />
                Cortex Scheduled
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="rounded-full text-xs font-medium px-2.5 py-0.5 bg-muted/40 text-muted-foreground border-border"
                title="Cortex is unreachable; monitors run as window-aware manual dry runs in this browser session."
              >
                Local Mode
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            {isConnected
              ? "Server-side LQL monitors evaluated continuously with incident correlation and channel routing."
              : "Test LQL alert rules live against Collector telemetry. Connect Cortex for continuous scheduled alerting."}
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

      {/* Horizontal Tab Bar + Inline Cortex Status */}
      <div className="border-b border-border flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Alerts sections"
          className="flex items-center gap-6 -mb-px"
          role="tablist"
        >
          {(
            [
              {
                id: "monitors",
                label: `Monitors (${monitors.length})`,
              },
              {
                id: "history",
                label: `Firing History (${history.length})`,
              },
              {
                id: "channels",
                label: `Notification Channels (${channels.length})`,
              },
            ] as { id: AlertsTab; label: string }[]
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
                  active
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 pb-2.5 text-xs">
          {cortexHealth.status === "connected" ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-mono">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-emerald-400"
              />
              Cortex Connected ({cortexHealth.latencyMs ?? 0}ms)
            </span>
          ) : cortexHealth.status === "checking" ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground font-mono">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse"
              />
              Checking Cortex...
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-destructive font-mono">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-destructive"
              />
              Cortex Offline
            </span>
          )}

          <button
            type="button"
            onClick={() => navigate("/settings")}
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </button>
        </div>
      </div>

      {/* Live Cortex Status Banner (shown when offline or checking; probes Cortex healthz) */}
      <CortexStatusBar
        cortexUrl={cortexUrl}
        onStatusChange={handleCortexStatusChange}
        hideWhenConnected
      />

      {/* Tab Content */}
      {activeTab === "monitors" && (
        <section aria-label="LQL Monitors">
          {monitors.length === 0 ? (
            <Card className="bg-card border-border">
              <CardContent className="p-8 text-center space-y-3">
                <p className="text-sm font-medium text-foreground">
                  No LQL monitors configured
                </p>
                <p className="text-xs text-muted-foreground">
                  {isConnected
                    ? "Create your first server-side LQL monitor to start continuous alerting."
                    : "Create a custom monitor or restore the four starter presets."}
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
                  {!isConnected && (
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
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <div
              className={cn(
                "grid gap-5 items-start",
                selectedMonitor
                  ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px]"
                  : "grid-cols-1",
              )}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {monitors.map((monitor) => (
                  <MonitorCard
                    key={monitor.id}
                    monitor={monitor}
                    channels={channels}
                    evaluation={evaluations[monitor.id]}
                    selected={selectedMonitor?.id === monitor.id}
                    onSelect={(m) => {
                      setSelectedMonitorId(m.id);
                      setDrawerDismissed(false);
                    }}
                    onTestNow={(m) => {
                      void runSingleMonitor(m);
                    }}
                    onSilence={(m) => handleSilenceMonitor(m, 60)}
                    onUnsilence={handleUnsilenceMonitor}
                    onRunInExplore={handleRunInExplore}
                    onPinToDashboard={handlePinToDashboard}
                    onEdit={handleOpenEdit}
                    onDuplicate={handleDuplicateMonitor}
                    onToggle={handleToggleMonitor}
                    onDelete={handleDeleteMonitor}
                  />
                ))}
              </div>

              {selectedMonitor && (
                <MonitorDetailDrawer
                  monitor={selectedMonitor}
                  channels={channels}
                  storeHistory={history}
                  cortexSynced={cortexSynced}
                  onClose={() => setDrawerDismissed(true)}
                  onEdit={handleOpenEdit}
                  onSilence={handleSilenceMonitor}
                  onUnsilence={handleUnsilenceMonitor}
                />
              )}
            </div>
          )}
        </section>
      )}

      {activeTab === "history" && (
        <FiringHistoryTab
          history={history}
          cortexSynced={cortexSynced}
          onSelectMonitorId={(id) => {
            setSelectedMonitorId(id);
            setDrawerDismissed(false);
            setActiveTab("monitors");
          }}
        />
      )}

      {activeTab === "channels" && (
        <NotificationChannelsTab
          channels={channels}
          cortexSynced={cortexSynced}
          onCreateChannel={addChannel}
          onUpdateChannel={updateChannel}
          onDeleteChannel={deleteChannel}
          onTestChannel={testChannel}
        />
      )}

      {/* Create / Edit Monitor Modal */}
      <MonitorEditorModal
        open={editorOpen}
        monitor={editingMonitor}
        channels={channels}
        cortexConnected={isConnected}
        onOpenChange={setEditorOpen}
        onSave={handleSaveMonitor}
      />
    </div>
  );
}
