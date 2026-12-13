import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertCircle,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type { CortexIncidentSummary, IncidentSeverity } from "@/types/cortex";

export type QueueStatusFilter = "all" | "active" | "resolved";
export type QueueSeverityFilter = "all" | "critical" | "high" | "medium" | "low";

interface IncidentQueueRailProps {
  incidents: CortexIncidentSummary[];
  total: number;
  selectedIncidentId: string;
  loading: boolean;
  error: string | null;
  unsupported: boolean;
  statusFilter: QueueStatusFilter;
  severityFilter: QueueSeverityFilter;
  searchQuery: string;
  collapsed: boolean;
  onSelectIncident: (incidentId: string) => void;
  onStatusFilterChange: (status: QueueStatusFilter) => void;
  onSeverityFilterChange: (severity: QueueSeverityFilter) => void;
  onSearchChange: (query: string) => void;
  onRefresh: () => void;
  onToggleCollapse: () => void;
}

const SEVERITY_BADGE_STYLES: Record<IncidentSeverity, string> = {
  critical: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  high: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  medium: "bg-sky-500/15 text-sky-300 border-sky-500/25",
  low: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  unknown: "bg-muted/60 text-muted-foreground border-border",
};

function formatRelativeTime(timestamp: string): string {
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) return timestamp;
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function IncidentQueueRail({
  incidents,
  total,
  selectedIncidentId,
  loading,
  error,
  unsupported,
  statusFilter,
  severityFilter,
  searchQuery,
  collapsed,
  onSelectIncident,
  onStatusFilterChange,
  onSeverityFilterChange,
  onSearchChange,
  onRefresh,
  onToggleCollapse,
}: IncidentQueueRailProps) {
  const visibleIncidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return incidents;
    return incidents.filter(
      (inc) =>
        inc.id.toLowerCase().includes(q) ||
        inc.primary_service.toLowerCase().includes(q) ||
        inc.affected_services.some((svc) => svc.toLowerCase().includes(q))
    );
  }, [incidents, searchQuery]);

  const [focusedIndex, setFocusedIndex] = useState<number>(-1);

  const clampedFocusedIndex =
    visibleIncidents.length === 0
      ? -1
      : focusedIndex >= visibleIncidents.length
        ? visibleIncidents.length - 1
        : focusedIndex;

  useEffect(() => {
    if (collapsed || visibleIncidents.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setFocusedIndex((prev) => {
          const current =
            prev >= 0
              ? prev
              : visibleIncidents.findIndex((i) => i.id === selectedIncidentId);
          return Math.min(visibleIncidents.length - 1, current + 1);
        });
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setFocusedIndex((prev) => {
          const current =
            prev >= 0
              ? prev
              : visibleIncidents.findIndex((i) => i.id === selectedIncidentId);
          return Math.max(0, current <= 0 ? 0 : current - 1);
        });
      } else if (event.key === "Enter" && clampedFocusedIndex >= 0) {
        const target = visibleIncidents[clampedFocusedIndex];
        if (target) {
          event.preventDefault();
          onSelectIncident(target.id);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    collapsed,
    visibleIncidents,
    selectedIncidentId,
    clampedFocusedIndex,
    onSelectIncident,
  ]);

  if (collapsed) {
    return (
      <aside
        aria-label="Incidents queue (collapsed)"
        className="w-11 shrink-0 border-r border-border bg-card/50 flex flex-col items-center py-3 gap-3"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggleCollapse}
          aria-label="Expand incidents queue"
          title="Expand incidents queue"
          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </Button>
        <span className="text-[10px] font-mono text-muted-foreground [writing-mode:vertical-rl] rotate-180 uppercase tracking-wider">
          Incidents ({total})
        </span>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Incidents queue"
      className="w-full lg:w-72 xl:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-border bg-card/50 flex flex-col min-h-0"
    >
      {/* Queue Header */}
      <div className="p-3.5 border-b border-border space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-foreground">
              Incidents
            </span>
            <span className="text-[11px] font-mono text-muted-foreground">
              {total} total
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh incidents list"
              title="Refresh incidents"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onToggleCollapse}
              aria-label="Collapse incidents queue"
              title="Collapse queue"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground hidden lg:inline-flex"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter by ID or service…"
            aria-label="Filter incidents"
            className="h-7 pl-8 pr-7 text-xs bg-background/70"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear incident filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Status Filter Chips */}
        <div
          className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-background border border-border"
          role="tablist"
          aria-label="Filter by status"
        >
          {(["all", "active", "resolved"] as const).map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onStatusFilterChange(status)}
                className={`py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                  active
                    ? "bg-purple-600/20 text-purple-300 border border-purple-500/30"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                {status}
              </button>
            );
          })}
        </div>

        {/* Severity Filter Chips */}
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by severity">
          {(["all", "critical", "high", "medium", "low"] as const).map((sev) => {
            const active = severityFilter === sev;
            return (
              <button
                key={sev}
                type="button"
                aria-pressed={active}
                onClick={() => onSeverityFilterChange(sev)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium capitalize border transition-colors ${
                  active
                    ? "bg-purple-600/20 text-purple-300 border-purple-500/30"
                    : "bg-background/50 text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {sev === "all" ? "Any severity" : sev}
              </button>
            );
          })}
        </div>
      </div>

      {/* Queue Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-border/70">
        {unsupported ? (
          <div className="p-4 text-xs space-y-2 text-muted-foreground" role="status">
            <div className="flex items-center gap-1.5 text-amber-400 font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Incident list unavailable</span>
            </div>
            <p className="leading-relaxed">
              This Cortex instance returned 404 for <code className="font-mono">GET /incidents</code>.
              Enter an Incident ID or Trace ID in the header above to reconstruct manually.
            </p>
          </div>
        ) : error ? (
          <div className="p-4 text-xs space-y-2.5 text-muted-foreground" role="alert">
            <div className="flex items-center gap-1.5 text-destructive font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Failed to load incidents</span>
            </div>
            <p className="leading-relaxed">{error}</p>
            <Button variant="outline" size="sm" onClick={onRefresh} className="h-7 text-xs gap-1.5">
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </div>
        ) : loading && incidents.length === 0 ? (
          <div className="p-6 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin text-purple-400" />
            <span>Loading incidents…</span>
          </div>
        ) : visibleIncidents.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No incidents match the current filters.
          </div>
        ) : (
          visibleIncidents.map((incident, index) => {
            const isSelected = incident.id === selectedIncidentId;
            const isFocused = index === clampedFocusedIndex;
            const severityStyle = SEVERITY_BADGE_STYLES[incident.severity] ?? SEVERITY_BADGE_STYLES.unknown;

            return (
              <button
                key={incident.id}
                type="button"
                onClick={() => {
                  setFocusedIndex(index);
                  onSelectIncident(incident.id);
                }}
                aria-current={isSelected ? "true" : undefined}
                data-focused={isFocused ? "true" : undefined}
                className={`w-full text-left p-3.5 border-l-2 transition-colors ${
                  isSelected
                    ? "bg-purple-600/[0.08] border-l-purple-500 hover:bg-purple-600/[0.12]"
                    : "border-l-transparent hover:bg-muted/30"
                } ${isFocused && !isSelected ? "ring-1 ring-inset ring-purple-500/40 bg-muted/20" : ""}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide border ${severityStyle}`}
                  >
                    {incident.severity}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {formatRelativeTime(incident.timestamp)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-foreground truncate">
                    {incident.id}
                  </span>
                  {incident.status === "active" ? (
                    <span className="text-[11px] text-emerald-400 flex items-center gap-1 shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Active
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground capitalize shrink-0">
                      {incident.status}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-muted-foreground truncate">
                  {incident.primary_service}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Keyboard Shortcut Footer Hint */}
      {!unsupported && visibleIncidents.length > 0 && (
        <div className="px-3.5 py-2 border-t border-border text-[10px] text-muted-foreground flex items-center justify-between">
          <span>Navigate queue</span>
          <span className="font-mono space-x-1">
            <kbd className="px-1 py-0.5 rounded bg-muted border border-border">j</kbd>
            <kbd className="px-1 py-0.5 rounded bg-muted border border-border">k</kbd>
            <kbd className="px-1 py-0.5 rounded bg-muted border border-border">↵</kbd>
          </span>
        </div>
      )}
    </aside>
  );
}
