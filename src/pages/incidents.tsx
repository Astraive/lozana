import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { reconstructIncident, getIncidentGraph, getIncidentsList } from "@/lib/api/cortex";
import { ApiError, isAbortError } from "@/lib/api/errors";
import { useDocumentTitle } from "@/lib/document-title";
import { isLatestRequest } from "@/lib/page-logic";
import { IncidentWorkbench } from "@/components/cortex/IncidentWorkbench";
import {
  IncidentQueueRail,
  type QueueSeverityFilter,
  type QueueStatusFilter,
} from "@/components/cortex/IncidentQueueRail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { AsyncStateCard } from "@/components/ui/async-state-card";
import { BrainCircuit, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { RequestGuard } from "@/lib/incident-request-guard";
import type {
  CortexIncidentSummary,
  CortexReconstruction,
  IncidentGraph,
} from "@/types/cortex";

function describeGraphError(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 404) {
    return "Cortex has not indexed a causal graph for this incident yet (404).";
  }
  return "Cortex could not load the causal graph for this incident.";
}

export default function IncidentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlIncidentId = searchParams.get("incident_id")?.trim() ?? "";
  const [mode, setMode] = useState<"fast" | "deep">("fast");

  // Queue rail state persists across incident selections
  const [incidents, setIncidents] = useState<CortexIncidentSummary[]>([]);
  const [totalIncidents, setTotalIncidents] = useState(0);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueUnsupported, setQueueUnsupported] = useState(false);
  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>("all");
  const [severityFilter, setSeverityFilter] = useState<QueueSeverityFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [railCollapsed, setRailCollapsed] = useState(false);
  const queueRequestIdRef = useRef(0);
  const queueAbortControllerRef = useRef<AbortController | null>(null);

  const fetchQueue = useCallback(
    (status: QueueStatusFilter, severity: QueueSeverityFilter) => {
      queueAbortControllerRef.current?.abort();
      const controller = new AbortController();
      queueAbortControllerRef.current = controller;
      const reqId = ++queueRequestIdRef.current;

      void getIncidentsList(
        {
          limit: 50,
          offset: 0,
          status: status === "all" ? undefined : status,
          severity: severity === "all" ? undefined : severity,
        },
        controller.signal
      )
        .then((res) => {
          if (controller.signal.aborted || !isLatestRequest(reqId, queueRequestIdRef.current)) return;
          setIncidents(res.incidents);
          setTotalIncidents(res.total);
          setQueueUnsupported(false);
          setQueueError(null);
        })
        .catch((err: unknown) => {
          if (
            controller.signal.aborted ||
            isAbortError(err) ||
            !isLatestRequest(reqId, queueRequestIdRef.current)
          ) {
            return;
          }
          if (err instanceof ApiError && err.status === 404) {
            setQueueUnsupported(true);
            setIncidents([]);
            setTotalIncidents(0);
            setQueueError(null);
          } else {
            setQueueUnsupported(false);
            setQueueError("Unable to reach Cortex incident list. Check your connection and retry.");
          }
        })
        .finally(() => {
          if (controller.signal.aborted || !isLatestRequest(reqId, queueRequestIdRef.current)) return;
          setQueueLoading(false);
        });
    },
    []
  );

  useEffect(() => {
    fetchQueue(statusFilter, severityFilter);
    return () => {
      queueAbortControllerRef.current?.abort();
      queueAbortControllerRef.current = null;
    };
  }, [fetchQueue, statusFilter, severityFilter]);

  const handleStatusFilterChange = useCallback((nextStatus: QueueStatusFilter) => {
    setQueueLoading(true);
    setQueueError(null);
    setStatusFilter(nextStatus);
  }, []);

  const handleSeverityFilterChange = useCallback((nextSeverity: QueueSeverityFilter) => {
    setQueueLoading(true);
    setQueueError(null);
    setSeverityFilter(nextSeverity);
  }, []);

  const handleRefreshQueue = useCallback(() => {
    setQueueLoading(true);
    setQueueError(null);
    fetchQueue(statusFilter, severityFilter);
  }, [fetchQueue, statusFilter, severityFilter]);

  const handleSelectIncident = useCallback(
    (incidentId: string) => {
      const trimmed = incidentId.trim();
      if (!trimmed) return;
      setSearchParams({ incident_id: trimmed });
    },
    [setSearchParams]
  );

  return (
    <IncidentWorkbenchPage
      key={urlIncidentId}
      urlIncidentId={urlIncidentId}
      mode={mode}
      onModeChange={setMode}
      incidents={incidents}
      totalIncidents={totalIncidents}
      queueLoading={queueLoading}
      queueError={queueError}
      queueUnsupported={queueUnsupported}
      statusFilter={statusFilter}
      severityFilter={severityFilter}
      searchQuery={searchQuery}
      railCollapsed={railCollapsed}
      onStatusFilterChange={handleStatusFilterChange}
      onSeverityFilterChange={handleSeverityFilterChange}
      onSearchChange={setSearchQuery}
      onRefreshQueue={handleRefreshQueue}
      onToggleRail={() => setRailCollapsed((prev) => !prev)}
      onSelectIncident={handleSelectIncident}
    />
  );
}

interface IncidentWorkbenchPageProps {
  urlIncidentId: string;
  mode: "fast" | "deep";
  onModeChange: (mode: "fast" | "deep") => void;
  incidents: CortexIncidentSummary[];
  totalIncidents: number;
  queueLoading: boolean;
  queueError: string | null;
  queueUnsupported: boolean;
  statusFilter: QueueStatusFilter;
  severityFilter: QueueSeverityFilter;
  searchQuery: string;
  railCollapsed: boolean;
  onStatusFilterChange: (status: QueueStatusFilter) => void;
  onSeverityFilterChange: (severity: QueueSeverityFilter) => void;
  onSearchChange: (query: string) => void;
  onRefreshQueue: () => void;
  onToggleRail: () => void;
  onSelectIncident: (incidentId: string) => void;
}

function IncidentWorkbenchPage({
  urlIncidentId,
  mode,
  onModeChange,
  incidents,
  totalIncidents,
  queueLoading,
  queueError,
  queueUnsupported,
  statusFilter,
  severityFilter,
  searchQuery,
  railCollapsed,
  onStatusFilterChange,
  onSeverityFilterChange,
  onSearchChange,
  onRefreshQueue,
  onToggleRail,
  onSelectIncident,
}: IncidentWorkbenchPageProps) {
  const [incidentIdInput, setIncidentIdInput] = useState(urlIncidentId);
  const [reconstruction, setReconstruction] = useState<CortexReconstruction | null>(null);
  const [graph, setGraph] = useState<IncidentGraph | null>(null);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [loading, setLoading] = useState(Boolean(urlIncidentId));
  const [error, setError] = useState(false);

  useDocumentTitle(
    reconstruction?.title
      ? `${reconstruction.title} - Incidents`
      : urlIncidentId
        ? `Incident ${urlIncidentId} - Incidents`
        : undefined,
    "Incidents",
  );
  const modeRef = useRef(mode);
  const requestGuardRef = useRef(new RequestGuard());
  const abortControllerRef = useRef<AbortController | null>(null);
  const graphAbortControllerRef = useRef<AbortController | null>(null);
  // Incremented for every request (and on navigation) so late responses from a
  // superseded request cannot overwrite the current view.
  const requestIdRef = useRef(0);
  const graphRequestIdRef = useRef(0);

  const loadIncident = useCallback(
    (targetId: string, targetMode: "fast" | "deep") => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const guard = requestGuardRef.current;
      const token = guard.begin();
      const requestId = ++requestIdRef.current;

      const recPromise = reconstructIncident(targetId, targetMode, controller.signal);
      const graphPromise = getIncidentGraph(targetId, 2, controller.signal).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );

      void recPromise
        .then(
          async (recValue) => {
            const graphResult = await graphPromise;
            if (controller.signal.aborted || !guard.isCurrent(token)) return;
            if (!isLatestRequest(requestId, requestIdRef.current)) return;

            setReconstruction(recValue);
            setError(false);

            if (graphResult.status === "fulfilled") {
              setGraph(graphResult.value);
              setGraphError(null);
            } else if (!isAbortError(graphResult.reason)) {
              setGraph(null);
              setGraphError(describeGraphError(graphResult.reason));
            }

            toast.success("Incident reconstructed by Cortex");
          },
          (reason: unknown) => {
            if (controller.signal.aborted || !guard.isCurrent(token)) return;
            if (!isLatestRequest(requestId, requestIdRef.current)) return;
            if (isAbortError(reason)) return;

            controller.abort();
            setError(true);
            setReconstruction(null);
            setGraph(null);
            setGraphError(null);
            toast.error("Cortex could not reconstruct this incident");
          }
        )
        .finally(() => {
          if (!guard.isCurrent(token)) return;
          if (!isLatestRequest(requestId, requestIdRef.current)) return;
          setLoading(false);
        });
    },
    []
  );

  const retryGraph = useCallback(() => {
    if (!urlIncidentId) return;
    graphAbortControllerRef.current?.abort();
    const controller = new AbortController();
    graphAbortControllerRef.current = controller;
    const reqId = ++graphRequestIdRef.current;
    setGraphLoading(true);
    setGraphError(null);

    void getIncidentGraph(urlIncidentId, 2, controller.signal)
      .then((graphData) => {
        if (controller.signal.aborted || !isLatestRequest(reqId, graphRequestIdRef.current)) return;
        setGraph(graphData);
        setGraphError(null);
      })
      .catch((reason: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(reason) ||
          !isLatestRequest(reqId, graphRequestIdRef.current)
        ) {
          return;
        }
        setGraph(null);
        setGraphError(describeGraphError(reason));
      })
      .finally(() => {
        if (controller.signal.aborted || !isLatestRequest(reqId, graphRequestIdRef.current)) return;
        setGraphLoading(false);
      });
  }, [urlIncidentId]);

  const startReconstruction = (
    targetId: string,
    targetMode: "fast" | "deep" = mode
  ) => {
    if (!targetId) return;
    setLoading(true);
    setError(false);
    setReconstruction(null);
    setGraph(null);
    setGraphError(null);
    void loadIncident(targetId, targetMode);
  };

  useEffect(() => {
    const guard = requestGuardRef.current;
    if (urlIncidentId) {
      void loadIncident(urlIncidentId, modeRef.current);
    }
    return () => {
      // A request still in flight when this keyed page unmounts must be
      // aborted and must not write stale state.
      guard.invalidate();
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      graphAbortControllerRef.current?.abort();
      graphAbortControllerRef.current = null;
    };
  }, [loadIncident, urlIncidentId]);

  const handleModeChange = (nextMode: "fast" | "deep") => {
    onModeChange(nextMode);
    modeRef.current = nextMode;
    setIncidentIdInput(urlIncidentId);
    if (urlIncidentId) startReconstruction(urlIncidentId, nextMode);
  };

  const handleSubmit = () => {
    const targetId = incidentIdInput.trim();
    if (!targetId) return;
    if (targetId === urlIncidentId) startReconstruction(targetId);
    else onSelectIncident(targetId);
  };

  return (
    <div className="flex flex-col min-h-[calc(100vh-4rem)] pb-8">
      {/* Top RCA Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4 mb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-status-accent-surface border border-status-accent-border flex items-center justify-center text-status-accent shrink-0">
            <BrainCircuit className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Cortex Autonomous RCA</h1>
            <p className="text-xs text-muted-foreground">
              Incident reconstruction and causal evidence reported by Cortex
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 max-w-md w-full">
          <Input
            value={incidentIdInput}
            onChange={(event) => setIncidentIdInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") handleSubmit();
            }}
            placeholder="Incident ID or Trace ID…"
            aria-label="Incident ID or trace ID"
            className="text-xs h-8 font-mono"
          />
          <select
            value={mode}
            onChange={(event) => handleModeChange(event.target.value as "fast" | "deep")}
            aria-label="Reconstruction mode"
            className="h-8 rounded bg-background border border-input px-2 text-xs font-mono"
          >
            <option value="fast">Fast</option>
            <option value="deep">Deep</option>
          </select>
          <Button
            size="sm"
            onClick={handleSubmit}
            disabled={loading || !incidentIdInput.trim()}
            className="h-8 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white flex-shrink-0"
          >
            {loading ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BrainCircuit className="h-3.5 w-3.5" />
            )}
            Reconstruct
          </Button>
        </div>
      </div>

      {/* Split-Pane Triage Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 rounded-xl border border-border overflow-hidden bg-background/40">
        <IncidentQueueRail
          incidents={incidents}
          total={totalIncidents}
          selectedIncidentId={urlIncidentId}
          loading={queueLoading}
          error={queueError}
          unsupported={queueUnsupported}
          statusFilter={statusFilter}
          severityFilter={severityFilter}
          searchQuery={searchQuery}
          collapsed={railCollapsed}
          onSelectIncident={onSelectIncident}
          onStatusFilterChange={onStatusFilterChange}
          onSeverityFilterChange={onSeverityFilterChange}
          onSearchChange={onSearchChange}
          onRefresh={onRefreshQueue}
          onToggleCollapse={onToggleRail}
        />
        <div className="flex-1 min-w-0 p-5 overflow-y-auto">
          {loading ? (
            <AsyncStateCard
              state="loading"
              title="Reconstructing incident from Cortex evidence…"
              className="min-h-[420px]"
              contentClassName="min-h-[420px]"
            />
          ) : error ? (
            <AsyncStateCard
              state="error"
              title="Incident reconstruction unavailable"
              description="Cortex returned no reconstruction for this request. Verify the incident ID and active connection, then retry."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => startReconstruction(urlIncidentId)}
                  className="gap-1.5"
                >
                  <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                  Retry
                </Button>
              }
              className="min-h-[420px]"
              contentClassName="min-h-[420px]"
            />
          ) : reconstruction ? (
            <IncidentWorkbench
              reconstruction={reconstruction}
              incidentGraph={graph}
              graphLoading={graphLoading}
              graphError={graphError}
              onRetryGraph={retryGraph}
              onSelectIncident={onSelectIncident}
            />
          ) : (
            <Card className="min-h-[420px] bg-card border-border">
              <CardContent className="min-h-[420px] flex flex-col items-center justify-center gap-3 text-center">
                <Search className="h-8 w-8 text-muted-foreground" />
                <div>
                  <p className="text-sm font-semibold">Choose an incident to reconstruct</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Select an incident from the queue or enter an incident or trace ID above to view Cortex reconstruction evidence.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
