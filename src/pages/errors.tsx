import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  useDistinctEnvironments,
  useDistinctServices,
  useErrorGroups,
  useErrorOccurrences,
} from "@/lib/hooks";
import { errorMessage, formatHealthMetric } from "@/lib/page-logic";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBanner } from "@/components/ui/status-banner";
import { AlertTriangle, Bug, Search } from "lucide-react";
import { buildErrorExploreQuery } from "@/lib/lql/explore-query";
import {
  countLoadedErrorKpiValues,
  formatErrorTimestamp,
  normalizeErrorGroups,
  normalizeErrorOccurrence,
  type ErrorSortBy,
  type ErrorTimeWindow,
  type NormalizedErrorGroup,
} from "@/lib/errors/error-groups";
import { ErrorOccurrenceDrawer } from "@/components/errors/ErrorOccurrenceDrawer";
import { getQueryResultCompleteness } from "@/lib/events/pagination";

const EMPTY_ROWS: Record<string, unknown>[] = [];
const EMPTY_OPTIONS: string[] = [];

const TIME_WINDOW_OPTIONS: { value: ErrorTimeWindow; label: string }[] = [
  { value: "1h", label: "Last 1h" },
  { value: "6h", label: "Last 6h" },
  { value: "24h", label: "Last 24h" },
  { value: "7d", label: "Last 7d" },
  { value: "30d", label: "Last 30d" },
  { value: "all", label: "All Time" },
];

const SORT_OPTIONS: { value: ErrorSortBy; label: string }[] = [
  { value: "count", label: "Sort: Occurrences" },
  { value: "last_seen", label: "Sort: Last Seen" },
  { value: "first_seen", label: "Sort: First Seen" },
];

export default function ErrorsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [environmentFilter, setEnvironmentFilter] = useState("");
  const [timeWindow, setTimeWindow] = useState<ErrorTimeWindow>("24h");
  const [sortBy, setSortBy] = useState<ErrorSortBy>("count");
  const [selectedFingerprint, setSelectedFingerprint] = useState<string | null>(null);

  const rowButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const servicesQuery = useDistinctServices();
  const environmentsQuery = useDistinctEnvironments();

  const errorGroupsQuery = useErrorGroups({
    service: serviceFilter || undefined,
    environment: environmentFilter || undefined,
    timeWindow,
    sortBy,
    limit: 200,
  });

  const rows = errorGroupsQuery.data?.rows ?? EMPTY_ROWS;
  const metricsUnavailable = errorGroupsQuery.isLoading || errorGroupsQuery.isError;
  const hasErrorGroupsData = Boolean(errorGroupsQuery.data) && !metricsUnavailable;
  const completeness = hasErrorGroupsData
    ? getQueryResultCompleteness(errorGroupsQuery.data)
    : undefined;
  const hasMore = completeness === "truncated";
  const isCompletenessUnknown = completeness === "unknown";
  const isIncomplete = hasMore || isCompletenessUnknown;
  const kpiSummary = errorGroupsQuery.kpiSummary;
  const kpiLoading = !kpiSummary && errorGroupsQuery.isLoading;
  const kpiUnavailable = !kpiSummary && errorGroupsQuery.isError;

  const errorGroups = useMemo(
    () => normalizeErrorGroups(rows, sortBy),
    [rows, sortBy],
  );

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return errorGroups;
    return errorGroups.filter(
      (g) =>
        g.error_type.toLowerCase().includes(q) ||
        g.error_code.toLowerCase().includes(q) ||
        g.service.toLowerCase().includes(q) ||
        g.message_pattern.toLowerCase().includes(q),
    );
  }, [errorGroups, search]);

  const selectedGroup = useMemo(
    () => filteredGroups.find((g) => g.fingerprint === selectedFingerprint) ?? null,
    [filteredGroups, selectedFingerprint],
  );

  const occurrencesQuery = useErrorOccurrences(
    selectedGroup,
    {
      environment: environmentFilter || undefined,
      timeWindow,
    },
    50,
  );

  const occurrences = useMemo(
    () => (occurrencesQuery.data?.rows ?? EMPTY_ROWS).map(normalizeErrorOccurrence),
    [occurrencesQuery.data?.rows],
  );

  const totalErrorEvents = useMemo(
    () => errorGroups.reduce((sum, g) => sum + g.count, 0),
    [errorGroups],
  );

  const distinctErrorTypesCount = useMemo(
    () => countLoadedErrorKpiValues(rows, "error.type"),
    [rows],
  );

  const failingServicesCount = useMemo(
    () => countLoadedErrorKpiValues(rows, "service"),
    [rows],
  );

  const formatKpi = (serverCount: number | undefined, loaded: number) =>
    serverCount !== undefined ? serverCount.toLocaleString() : `${loaded.toLocaleString()}${isIncomplete ? "+" : ""}`;

  const serviceOptions = useMemo(() => {
    const set = new Set<string>(servicesQuery.data ?? EMPTY_OPTIONS);
    for (const group of errorGroups) {
      if (group.service && group.service !== "unknown") set.add(group.service);
    }
    return Array.from(set).sort();
  }, [servicesQuery.data, errorGroups]);

  const environmentOptions = useMemo(() => {
    const set = new Set<string>(environmentsQuery.data ?? EMPTY_OPTIONS);
    return Array.from(set).sort();
  }, [environmentsQuery.data]);

  const closeDrawer = () => {
    const currentFp = selectedFingerprint;
    setSelectedFingerprint(null);
    if (currentFp) {
      const btn = rowButtonRefs.current.get(currentFp);
      btn?.focus();
    }
  };

  useEffect(() => {
    if (!selectedGroup) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectedFingerprint(null);
        const btn = rowButtonRefs.current.get(selectedGroup.fingerprint);
        btn?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedGroup]);

  const handleGroupKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (filteredGroups.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowDown") {
      nextIndex = Math.min(filteredGroups.length - 1, index + 1);
    } else if (event.key === "ArrowUp") {
      nextIndex = Math.max(0, index - 1);
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = filteredGroups.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const target = filteredGroups[nextIndex];
      if (target) {
        rowButtonRefs.current.get(target.fingerprint)?.focus();
      }
    }
  };

  const handleExplore = (group: NormalizedErrorGroup) => {
    const query = buildErrorExploreQuery(group.service, {
      errorType: group.raw_error_type || undefined,
      errorCode: group.raw_error_code || undefined,
    });
    navigate(`/explore?q=${encodeURIComponent(query)}`);
  };

  const handleViewTrace = (traceId: string) => {
    navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`);
  };

  const handleReconstructCortex = (incidentOrTraceId: string) => {
    navigate(`/incidents?incident_id=${encodeURIComponent(incidentOrTraceId)}`);
  };

  return (
    <div className="space-y-5 pb-16">
      {/* Page Header */}
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <div className="h-9 w-9 rounded-lg bg-status-error-surface border border-status-error-border flex items-center justify-center text-status-error shrink-0">
          <Bug className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Error Intelligence &amp; Fingerprinting
          </h1>
          <p className="text-xs text-muted-foreground">
            Intelligent error grouping, panic diagnostics, and autonomous root-cause triggers
          </p>
        </div>
      </div>

      {/* Filter & Sort Toolbar */}
      <section
        aria-label="Error filters and sorting"
        className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-card/60 px-3 py-2.5"
      >
        <FormField
          label="Search error signatures"
          srOnly
          className="relative flex-1 min-w-[200px] max-w-xs"
        >
          {({ id }) => (
            <>
              <Search
                className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground pointer-events-none"
                aria-hidden="true"
              />
              <Input
                id={id}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search error signatures..."
                className="pl-8 text-xs h-8"
              />
            </>
          )}
        </FormField>

        <Select
          aria-label="Filter by service"
          value={serviceFilter}
          onChange={(e) => setServiceFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="">All Services</option>
          {serviceOptions.map((svc) => (
            <option key={svc} value={svc}>
              {svc}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by environment"
          value={environmentFilter}
          onChange={(e) => setEnvironmentFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="">All Environments</option>
          {environmentOptions.map((env) => (
            <option key={env} value={env}>
              {env}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Time window"
          value={timeWindow}
          onChange={(e) => setTimeWindow(e.target.value as ErrorTimeWindow)}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
        >
          {TIME_WINDOW_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Sort error groups"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as ErrorSortBy)}
          className="sm:ml-auto h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>
      </section>

      {/* Summary KPI Cards (server-aggregated totals via LQL summarize) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Total Error Events
            </span>
            {kpiLoading ? (
              <div
                role="status"
                aria-label="Loading total error events"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : kpiUnavailable ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-status-error tabular-nums">
                {formatKpi(kpiSummary?.totalErrors, totalErrorEvents)}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Distinct Error Types
            </span>
            {kpiLoading ? (
              <div
                role="status"
                aria-label="Loading distinct error types"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : kpiUnavailable ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-status-accent tabular-nums">
                {formatKpi(kpiSummary?.distinctErrorTypes, distinctErrorTypesCount)}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card border-border">
          <CardContent className="p-4 space-y-1">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Failing Services
            </span>
            {kpiLoading ? (
              <div
                role="status"
                aria-label="Loading failing services"
                className="h-8 w-16 animate-pulse rounded bg-muted"
              />
            ) : kpiUnavailable ? (
              <div className="text-2xl font-bold font-mono text-muted-foreground">--</div>
            ) : (
              <div className="text-2xl font-bold font-mono text-status-warning tabular-nums">
                {formatKpi(kpiSummary?.failingServices, failingServicesCount)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {kpiSummary ? (
        <p className="text-xs text-muted-foreground">
          Server counts; distinct counts may be approximate.
        </p>
      ) : errorGroupsQuery.data && !metricsUnavailable ? (
        <p className="text-xs text-muted-foreground">
          {isCompletenessUnknown
            ? "KPI totals based on loaded error groups only; collector did not report truncation metadata so totals may be incomplete."
            : "KPI totals based on loaded error groups."}
        </p>
      ) : null}

      {/* Master-Detail Workspace */}
      <div
        className={
          selectedGroup
            ? "grid grid-cols-1 lg:grid-cols-2 gap-4 items-start"
            : "space-y-3"
        }
      >
        {/* Left Pane: Error Groups List */}
        <section aria-label="Error groups" className="space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Error Groups ({formatHealthMetric(metricsUnavailable ? null : filteredGroups.length)})
              </h2>
              {hasMore && (
                <Badge
                  variant="warning"
                  className="text-[10px] px-1.5 py-0 gap-1"
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  Partial sample
                </Badge>
              )}
              {isCompletenessUnknown && (
                <Badge
                  variant="warning"
                  className="text-[10px] px-1.5 py-0 gap-1"
                  title="Collector did not report truncation metadata; additional error groups may exist on the server."
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  Completeness unknown
                </Badge>
              )}
            </div>
            {!metricsUnavailable && filteredGroups.length !== errorGroups.length && (
              <span className="text-[11px] text-muted-foreground">
                Showing {filteredGroups.length} of {errorGroups.length}
              </span>
            )}
          </div>

          {errorGroupsQuery.isLoading ? (
            <div className="p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
              Loading error groups…
            </div>
          ) : errorGroupsQuery.isError ? (
            <StatusBanner
              variant="error"
              className="p-12 text-center rounded-xl"
              title="Failed to load error groups"
              description={errorMessage(errorGroupsQuery.error)}
            />
          ) : filteredGroups.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
              {search.trim().length > 0
                ? "No error groups matching search query."
                : isCompletenessUnknown
                  ? "No error groups returned, but collector did not report truncation metadata so results may be incomplete."
                  : serviceFilter || environmentFilter
                    ? "No error groups matching the current filters."
                    : "No error events recorded in the active scope."}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredGroups.map((group, index) => {
                const isSelected = selectedGroup?.fingerprint === group.fingerprint;
                return (
                  <button
                    key={group.fingerprint}
                    type="button"
                    ref={(node) => {
                      if (node) {
                        rowButtonRefs.current.set(group.fingerprint, node);
                      } else {
                        rowButtonRefs.current.delete(group.fingerprint);
                      }
                    }}
                    aria-expanded={isSelected}
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() =>
                      setSelectedFingerprint((prev) =>
                        prev === group.fingerprint ? null : group.fingerprint,
                      )
                    }
                    onKeyDown={(e) => handleGroupKeyDown(e, index)}
                    className={`w-full text-left p-3.5 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? "bg-card border-purple-500/70 ring-1 ring-purple-500/25 shadow-sm"
                        : "bg-card border-border hover:border-muted-foreground/40 hover:bg-accent/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <Badge variant="destructive" className="font-mono text-[10px]">
                          {group.error_code}
                        </Badge>
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {group.service}
                        </Badge>
                      </div>
                      <span className="text-xs font-mono font-semibold text-foreground shrink-0 tabular-nums">
                        {group.count.toLocaleString()} {group.count === 1 ? "event" : "events"}
                      </span>
                    </div>

                    <div className="mt-2 text-sm font-mono font-bold text-foreground truncate">
                      {group.error_type}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground truncate">
                      {group.message_pattern}
                    </p>

                    <div className="mt-2.5 text-[11px] font-mono text-muted-foreground">
                      First: {formatErrorTimestamp(group.first_seen)} · Last:{" "}
                      {formatErrorTimestamp(group.last_seen)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Pane: Occurrence Triage Drawer */}
        {selectedGroup && (
          <ErrorOccurrenceDrawer
            key={selectedGroup.fingerprint}
            group={selectedGroup}
            occurrences={occurrences}
            isLoading={occurrencesQuery.isLoading}
            isError={occurrencesQuery.isError}
            error={occurrencesQuery.error}
            onClose={closeDrawer}
            onExplore={handleExplore}
            onViewTrace={handleViewTrace}
            onReconstructCortex={handleReconstructCortex}
          />
        )}
      </div>
    </div>
  );
}
