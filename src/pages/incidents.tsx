import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { reconstructIncident, getIncidentGraph } from "@/lib/api/cortex";
import { isAbortError } from "@/lib/api/errors";
import { useDocumentTitle } from "@/lib/document-title";
import { useIncidentsList } from "@/lib/hooks";
import { isLatestRequest } from "@/lib/page-logic";
import { IncidentWorkbench } from "@/components/cortex/IncidentWorkbench";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle, ArrowRight, BrainCircuit, RefreshCw, Search, Server } from "lucide-react";
import { toast } from "sonner";
import { RequestGuard } from "@/lib/incident-request-guard";
import type { CortexReconstruction, IncidentGraph } from "@/types/cortex";

function severityBadgeClass(severity: CortexReconstruction["severity"] | string | undefined): string {
  switch (severity) {
    case "critical":
      return "text-red-400 border-red-500/30 bg-red-500/10";
    case "high":
      return "text-orange-400 border-orange-500/30 bg-orange-500/10";
    case "medium":
      return "text-amber-400 border-amber-500/30 bg-amber-500/10";
    case "low":
      return "text-sky-400 border-sky-500/30 bg-sky-500/10";
    default:
      return "text-muted-foreground";
  }
}

function RecentIncidentsPicker({
  onSelectIncident,
}: {
  onSelectIncident: (incidentId: string) => void;
}) {
  const incidentsQuery = useIncidentsList(20);
  const incidents = incidentsQuery.data?.incidents ?? [];

  return (
    <Card className="min-h-[420px] bg-card border-border">
      <CardContent className="p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/70">
          <h2 className="text-sm font-semibold tracking-tight">
            {incidentsQuery.isLoading
              ? "Recent Incidents"
              : `Recent Incidents (${incidents.length})`}
          </h2>
          <p className="text-xs text-muted-foreground">
            Select an incident to reconstruct its causal graph in Cortex
          </p>
        </div>

        {incidentsQuery.isLoading ? (
          <div
            role="status"
            aria-label="Loading recent incidents"
            className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-muted-foreground"
          >
            <RefreshCw className="h-5 w-5 animate-spin" />
            <p className="text-xs">Loading recent incidents from Cortex…</p>
          </div>
        ) : incidentsQuery.isError ? (
          <div className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-center">
            <AlertCircle className="h-7 w-7 text-destructive" />
            <div>
              <p className="text-sm font-semibold">Recent incidents unavailable</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Could not load recent incidents from Cortex. You can still enter an incident or trace ID above to reconstruct directly.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => incidentsQuery.refetch()}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        ) : incidents.length === 0 ? (
          <div className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-center">
            <Search className="h-8 w-8 text-muted-foreground" />
            <div>
              <p className="text-sm font-semibold">Choose an incident to reconstruct</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                No recent incidents reported by Cortex yet. Enter a real incident or trace ID above to reconstruct.
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border/60 rounded-lg border border-border/70 overflow-hidden">
            {incidents.map((incident) => {
              const severity = incident.severity || "unknown";
              const title = incident.title || `Incident ${incident.incident_id}`;
              const rootCauseService = incident.root_cause_service || "Unknown service";

              return (
                <button
                  key={incident.incident_id}
                  type="button"
                  onClick={() => onSelectIncident(incident.incident_id)}
                  className="w-full text-left p-4 bg-card hover:bg-accent/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 group cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-semibold text-primary">
                        {incident.incident_id}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] capitalize font-mono ${severityBadgeClass(severity)}`}
                      >
                        {severity}
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground">
                        <Server className="h-3 w-3" aria-hidden="true" />
                        {rootCauseService}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-foreground truncate">
                      {title}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-medium text-primary shrink-0">
                    <span>Reconstruct</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function IncidentsPage() {
  const [searchParams] = useSearchParams();
  const urlIncidentId = searchParams.get("incident_id")?.trim() ?? "";
  const [mode, setMode] = useState<"fast" | "deep">("fast");

  return (
    <IncidentWorkbenchPage
      key={urlIncidentId}
      urlIncidentId={urlIncidentId}
      mode={mode}
      onModeChange={setMode}
    />
  );
}

function IncidentWorkbenchPage({
  urlIncidentId,
  mode,
  onModeChange,
}: {
  urlIncidentId: string;
  mode: "fast" | "deep";
  onModeChange: (mode: "fast" | "deep") => void;
}) {
  const [, setSearchParams] = useSearchParams();
  const [incidentIdInput, setIncidentIdInput] = useState(urlIncidentId);
  const [reconstruction, setReconstruction] = useState<CortexReconstruction | null>(null);
  const [graph, setGraph] = useState<IncidentGraph | null>(null);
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
  // Incremented for every request (and on navigation) so late responses from a
  // superseded request cannot overwrite the current view.
  const requestIdRef = useRef(0);

  const loadIncident = useCallback((
    targetId: string,
    targetMode: "fast" | "deep",
  ) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const guard = requestGuardRef.current;
    const token = guard.begin();
    const requestId = ++requestIdRef.current;
    void Promise.all([
      reconstructIncident(targetId, targetMode, controller.signal),
      getIncidentGraph(targetId, 2, controller.signal),
    ])
      .then(([recData, graphData]) => {
        if (controller.signal.aborted || !guard.isCurrent(token)) return;
        if (!isLatestRequest(requestId, requestIdRef.current)) return;
        setReconstruction(recData);
        setGraph(graphData);
        toast.success("Incident reconstructed by Cortex");
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err) || !guard.isCurrent(token)) return;
        if (!isLatestRequest(requestId, requestIdRef.current)) return;
        setError(true);
        toast.error("Cortex could not reconstruct this incident");
      })
      .finally(() => {
        if (controller.signal.aborted || !guard.isCurrent(token)) return;
        if (!isLatestRequest(requestId, requestIdRef.current)) return;
        setLoading(false);
      });
  }, []);

  const startReconstruction = (
    targetId: string,
    targetMode: "fast" | "deep" = mode,
  ) => {
    if (!targetId) return;
    setLoading(true);
    setError(false);
    setReconstruction(null);
    setGraph(null);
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
    else setSearchParams({ incident_id: targetId });
  };

  return (
    <div className="space-y-6 max-w-7xl pb-16">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-purple-500/10 flex items-center justify-center text-purple-400">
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
            onKeyDown={(event) => { if (event.key === "Enter") handleSubmit(); }}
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
            {loading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <BrainCircuit className="h-3.5 w-3.5" />}
            Reconstruct
          </Button>
        </div>
      </div>

      {loading ? (
        <Card className="min-h-[420px] bg-card border-border">
          <CardContent className="min-h-[420px] flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <RefreshCw className="h-6 w-6 animate-spin" />
            <p className="text-sm">Reconstructing incident from Cortex evidence…</p>
          </CardContent>
        </Card>
      ) : error ? (
        <Card className="min-h-[420px] bg-card border-destructive/40">
          <CardContent className="min-h-[420px] flex flex-col items-center justify-center gap-3 text-center">
            <AlertCircle className="h-7 w-7 text-destructive" />
            <div>
              <p className="text-sm font-semibold">Incident reconstruction unavailable</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Cortex returned no reconstruction for this request. Verify the incident ID and active connection, then retry.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => startReconstruction(urlIncidentId)} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : reconstruction && graph ? (
        <IncidentWorkbench
          reconstruction={reconstruction}
          incidentGraph={graph}
        />
      ) : (
        <RecentIncidentsPicker
          onSelectIncident={(incidentId) => setSearchParams({ incident_id: incidentId })}
        />
      )}
    </div>
  );
}
