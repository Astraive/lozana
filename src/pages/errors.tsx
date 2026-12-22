import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  useErrorGroups,
  useErrorTrends,
  useErrorGroupSamples,
  useErrorGroupTriage,
  useUpdateErrorGroupTriage,
} from "@/lib/hooks";
import { useAppStore } from "@/stores/app.store";
import { errorMessage } from "@/lib/page-logic";
import { writeTextWithFeedback } from "@/lib/clipboard";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { StatusBanner } from "@/components/ui/status-banner";
import {
  ERROR_TRENDS_LIMIT,
  buildSparklineMap,
  buildTrendTimestampBounds,
  countLoadedErrorKpiValues,
  normalizeErrorGroupRows,
  normalizeErrorOccurrence,
  resolveEffectiveTriage,
  type ErrorGroupTriageStatus,
  type ErrorGroupWithTriage,
} from "@/lib/errors/error-groups";
import { buildErrorExploreQuery } from "@/lib/lql/explore-query";
import { ApiError } from "@/lib/api/errors";
import { getQueryResultCompleteness } from "@/lib/events/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertTriangle,
  Search,
  BrainCircuit,
  Bug,
  Copy,
  Check,
  EyeOff,
  RotateCcw,
  X,
  Activity,
  Compass,
  UserPlus,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";

type TriageTab = "unresolved" | "ignored" | "resolved" | "all";

const ERROR_GROUPS_LIMIT = 200;
const EMPTY_ROWS: Record<string, unknown>[] = [];

function formatUtcTime(iso: string | null | undefined): string {
  if (!iso) return "--:--:-- UTC";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.length >= 19 ? `${iso.substring(11, 19)} UTC` : iso;
  }
  return `${parsed.toISOString().substring(11, 19)} UTC`;
}

function initialsForAssignee(assignee: string): string {
  const cleaned = assignee.replace(/^@+/, "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function truncateTraceId(traceId: string): string {
  return traceId.length > 14 ? `${traceId.slice(0, 12)}…` : traceId;
}

function Sparkline({ buckets }: { buckets: number[] }) {
  const bars = buckets.length > 0 ? buckets : [0, 0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(...bars, 1);

  return (
    <div
      className="flex items-end gap-0.5 h-5"
      aria-label="Error volume trend"
      title={`Peak bucket: ${max.toLocaleString()} events`}
    >
      {bars.map((val, idx) => {
        const ratio = val / max;
        const heightPx = val === 0 ? 3 : Math.max(4, Math.round(ratio * 20));
        const opacityClass =
          val === 0
            ? "bg-muted-foreground/20"
            : ratio >= 0.8
              ? "bg-red-400"
              : ratio >= 0.5
                ? "bg-red-400/75"
                : "bg-red-400/45";
        return (
          <div
            key={idx}
            style={{ height: `${heightPx}px` }}
            className={`w-1.5 rounded-[2px] transition-all ${opacityClass}`}
          />
        );
      })}
    </div>
  );
}

export default function ErrorsPage() {
  const navigate = useNavigate();
  const timeRange = useAppStore((state) => state.timeRange);

  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<TriageTab>("unresolved");
  const [serviceFilter, setServiceFilter] = useState("all");
  const [selectedFingerprint, setSelectedFingerprint] = useState<string | null>(null);
  const [selectedOccurrenceIdx, setSelectedOccurrenceIdx] = useState(0);
  const [editingAssignee, setEditingAssignee] = useState(false);
  const [assigneeDraft, setAssigneeDraft] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const isMounted = useRef(true);
  const copyRequest = useRef(0);
  const resetTimeout = useRef<number | undefined>(undefined);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      copyRequest.current += 1;
      window.clearTimeout(resetTimeout.current);
    };
  }, []);

  const groupsQuery = useErrorGroups({
    timeRange,
    service: serviceFilter !== "all" ? serviceFilter : undefined,
    limit: ERROR_GROUPS_LIMIT,
  });
  const trendsQuery = useErrorTrends({
    timeRange,
    service: serviceFilter !== "all" ? serviceFilter : undefined,
  });
  const triageQuery = useErrorGroupTriage();
  const updateTriage = useUpdateErrorGroupTriage();

  const groupRows = groupsQuery.data?.rows ?? EMPTY_ROWS;
  const metricsUnavailable = groupsQuery.isLoading || groupsQuery.isError;
  const hasErrorGroupsData = Boolean(groupsQuery.data) && !metricsUnavailable;
  const completeness = hasErrorGroupsData
    ? getQueryResultCompleteness(groupsQuery.data)
    : undefined;
  const hasMore = completeness === "truncated";
  const isCompletenessUnknown = completeness === "unknown";
  const isGroupListTruncated = groupRows.length >= ERROR_GROUPS_LIMIT;
  const isIncomplete = hasMore || isCompletenessUnknown || isGroupListTruncated;
  const kpiSummary = groupsQuery.kpiSummary ?? undefined;
  const kpiLoading = !kpiSummary && groupsQuery.isLoading;
  const kpiUnavailable = !kpiSummary && groupsQuery.isError;
  const trendRows = trendsQuery.data?.rows ?? EMPTY_ROWS;
  const trendsFailed = trendsQuery.isError;
  const trendCompleteness =
    trendsQuery.data && !trendsQuery.isLoading && !trendsFailed
      ? getQueryResultCompleteness(trendsQuery.data)
      : undefined;
  const trendsTruncated =
    !trendsFailed &&
    Boolean(trendsQuery.data) &&
    (trendCompleteness === "truncated" || trendRows.length >= ERROR_TRENDS_LIMIT);
  const trendsUnknownCompleteness =
    !trendsFailed &&
    !trendsTruncated &&
    Boolean(trendsQuery.data) &&
    trendCompleteness === "unknown";
  const canTrustTrendData =
    Boolean(trendsQuery.data) &&
    !trendsQuery.isLoading &&
    !trendsFailed &&
    !trendsTruncated &&
    !trendsUnknownCompleteness;
  const triageMap = triageQuery.data;
  const triageUnsupported =
    triageQuery.isError &&
    triageQuery.error instanceof ApiError &&
    (triageQuery.error.status === 404 ||
      triageQuery.error.status === 405 ||
      triageQuery.error.status === 501);

  const sparklineMap = useMemo(
    () => (canTrustTrendData ? buildSparklineMap(trendRows, 8) : new Map<string, number[]>()),
    [canTrustTrendData, trendRows],
  );
  const trendBoundsMap = useMemo(
    () => (canTrustTrendData ? buildTrendTimestampBounds(trendRows) : new Map()),
    [canTrustTrendData, trendRows],
  );

  const errorGroups: ErrorGroupWithTriage[] = useMemo(() => {
    const normalized = normalizeErrorGroupRows(groupRows);
    return normalized.map((group) => {
      const bounds = trendBoundsMap.get(group.fingerprint);
      const firstSeen = group.first_seen || bounds?.firstSeen || "";
      const lastSeen = group.last_seen || bounds?.lastSeen || firstSeen;
      return {
        ...group,
        first_seen: firstSeen,
        last_seen: lastSeen,
        triage: resolveEffectiveTriage(triageMap?.[group.fingerprint], lastSeen),
        sparkline: sparklineMap.get(group.fingerprint) ?? [],
      };
    });
  }, [groupRows, triageMap, sparklineMap, trendBoundsMap]);

  const loadedTotalErrorEvents = useMemo(
    () => errorGroups.reduce((sum, group) => sum + group.count, 0),
    [errorGroups],
  );

  const distinctErrorTypesCount = useMemo(
    () => countLoadedErrorKpiValues(groupRows, "error.type"),
    [groupRows],
  );

  const failingServicesCount = useMemo(
    () => countLoadedErrorKpiValues(groupRows, "service"),
    [groupRows],
  );

  const formatKpi = (serverCount: number | undefined, loaded: number) =>
    serverCount !== undefined
      ? serverCount.toLocaleString()
      : `${loaded.toLocaleString()}${isIncomplete ? "+" : ""}`;

  const servicesList = useMemo(() => {
    const set = new Set(errorGroups.map((g) => g.service));
    if (serviceFilter !== "all") set.add(serviceFilter);
    return Array.from(set).sort();
  }, [errorGroups, serviceFilter]);

  const tabCounts = useMemo(() => {
    let unresolved = 0;
    let ignored = 0;
    let resolved = 0;
    for (const g of errorGroups) {
      if (g.triage.status === "resolved") resolved++;
      else if (g.triage.status === "ignored") ignored++;
      else unresolved++;
    }
    return { unresolved, ignored, resolved, all: errorGroups.length };
  }, [errorGroups]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return errorGroups.filter((g) => {
      if (activeTab !== "all" && g.triage.status !== activeTab) return false;
      if (serviceFilter !== "all" && g.service !== serviceFilter) return false;
      if (!q) return true;
      return (
        g.error_type.toLowerCase().includes(q) ||
        g.error_code.toLowerCase().includes(q) ||
        g.service.toLowerCase().includes(q) ||
        g.message_pattern.toLowerCase().includes(q) ||
        g.triage.assignee.toLowerCase().includes(q)
      );
    });
  }, [errorGroups, activeTab, serviceFilter, search]);

  const selectedGroup = useMemo(
    () =>
      selectedFingerprint
        ? errorGroups.find((g) => g.fingerprint === selectedFingerprint) ?? null
        : null,
    [errorGroups, selectedFingerprint],
  );

  const sampleFilter = useMemo(
    () =>
      selectedGroup
        ? {
            service: selectedGroup.service,
            errorType: selectedGroup.raw_error_type,
            errorCode: selectedGroup.raw_error_code,
          }
        : null,
    [selectedGroup],
  );

  const samplesQuery = useErrorGroupSamples(sampleFilter, timeRange, 10);

  const occurrences = useMemo(
    () => (samplesQuery.data?.rows ?? EMPTY_ROWS).map(normalizeErrorOccurrence),
    [samplesQuery.data?.rows],
  );

  const safeOccurrenceIdx =
    occurrences.length > 0 ? Math.min(selectedOccurrenceIdx, occurrences.length - 1) : 0;
  const activeOccurrence = occurrences[safeOccurrenceIdx] ?? null;

  const handleSelectGroup = (group: ErrorGroupWithTriage) => {
    if (selectedFingerprint === group.fingerprint) {
      setSelectedFingerprint(null);
      setEditingAssignee(false);
      return;
    }
    setSelectedFingerprint(group.fingerprint);
    setSelectedOccurrenceIdx(0);
    setEditingAssignee(false);
    setAssigneeDraft(group.triage.assignee);
  };

  const handleSetStatus = (
    group: ErrorGroupWithTriage,
    nextStatus: ErrorGroupTriageStatus,
    e?: React.MouseEvent,
  ) => {
    e?.stopPropagation();
    updateTriage.mutate(
      { fingerprint: group.fingerprint, payload: { status: nextStatus } },
      {
        onSuccess: () => {
          const label =
            nextStatus === "resolved"
              ? "Resolved"
              : nextStatus === "ignored"
                ? "Ignored"
                : "Reopened";
          toast.success(`${label} ${group.error_type}`);
        },
        onError: (err) => {
          toast.error(`Failed to update triage status: ${errorMessage(err)}`);
        },
      },
    );
  };

  const handleSaveAssignee = (group: ErrorGroupWithTriage, nextAssignee: string) => {
    const trimmed = nextAssignee.trim();
    updateTriage.mutate(
      { fingerprint: group.fingerprint, payload: { assignee: trimmed } },
      {
        onSuccess: () => {
          setEditingAssignee(false);
          toast.success(
            trimmed ? `Assigned ${group.error_type} to ${trimmed}` : `Unassigned ${group.error_type}`,
          );
        },
        onError: (err) => {
          toast.error(`Failed to update assignee: ${errorMessage(err)}`);
        },
      },
    );
  };

  const handleCopy = async (text: string, key: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const request = ++copyRequest.current;
    await writeTextWithFeedback(text, key, navigator.clipboard, {
      onSuccess: (resolvedKey) => {
        if (!isMounted.current || request !== copyRequest.current) return;
        setCopiedKey(resolvedKey);
        toast.success("Copied to clipboard");
        window.clearTimeout(resetTimeout.current);
        resetTimeout.current = window.setTimeout(() => {
          setCopiedKey(null);
          resetTimeout.current = undefined;
        }, 1500);
      },
      onError: () => {
        if (!isMounted.current || request !== copyRequest.current) return;
        toast.error("Failed to copy stack trace");
      },
    });
  };

  return (
    <div className="flex flex-col h-full min-h-[calc(100vh-7rem)] relative">
      {/* 1. Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg bg-status-error-surface border border-status-error-border flex items-center justify-center text-status-error shrink-0 mt-0.5">
            <Bug className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">
              Error Intelligence &amp; Fingerprinting
            </h1>
            <p className="text-xs text-muted-foreground">
              Intelligent error grouping, panic diagnostics, and autonomous root-cause triggers
            </p>
          </div>
        </div>

        <FormField
          label="Search error signatures"
          srOnly
          className="relative w-full md:w-72 shrink-0"
        >
          {({ id }) => (
            <>
              <Search
                className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none"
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
      </div>

      {/* 2. Slim 3-Metric Summary Strip */}
      <div className="mb-2 px-4 py-2.5 bg-card border border-border rounded-lg flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            Total Error Events:
          </span>
          {kpiLoading ? (
            <div
              role="status"
              aria-label="Loading total error events"
              className="h-5 w-14 animate-pulse rounded bg-muted"
            />
          ) : kpiUnavailable ? (
            <span className="text-sm font-bold font-mono text-muted-foreground">--</span>
          ) : (
            <span className="text-sm font-bold font-mono text-status-error tabular-nums">
              {formatKpi(kpiSummary?.totalErrors, loadedTotalErrorEvents)}
            </span>
          )}
        </div>

        <div className="hidden sm:block h-3.5 w-px bg-border" />

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            Distinct Error Types:
          </span>
          {kpiLoading ? (
            <div
              role="status"
              aria-label="Loading distinct error types"
              className="h-5 w-10 animate-pulse rounded bg-muted"
            />
          ) : kpiUnavailable ? (
            <span className="text-sm font-bold font-mono text-muted-foreground">--</span>
          ) : (
            <span
              className="text-sm font-bold font-mono text-status-accent tabular-nums"
              title={
                !kpiSummary && isIncomplete
                  ? `Showing top ${ERROR_GROUPS_LIMIT.toLocaleString()} error groups`
                  : undefined
              }
            >
              {formatKpi(kpiSummary?.distinctErrorTypes, distinctErrorTypesCount)}
            </span>
          )}
        </div>

        <div className="hidden sm:block h-3.5 w-px bg-border" />

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            Failing Services:
          </span>
          {kpiLoading ? (
            <div
              role="status"
              aria-label="Loading failing services"
              className="h-5 w-8 animate-pulse rounded bg-muted"
            />
          ) : kpiUnavailable ? (
            <span className="text-sm font-bold font-mono text-muted-foreground">--</span>
          ) : (
            <span
              className="text-sm font-bold font-mono text-status-warning tabular-nums"
              title={
                !kpiSummary && isIncomplete
                  ? `Services across top ${ERROR_GROUPS_LIMIT.toLocaleString()} error groups`
                  : undefined
              }
            >
              {formatKpi(kpiSummary?.failingServices, failingServicesCount)}
            </span>
          )}
        </div>

        {hasMore ? (
          <Badge variant="warning" className="ml-auto text-[10px] px-1.5 py-0 gap-1">
            <AlertTriangle className="h-2.5 w-2.5" />
            Partial sample
          </Badge>
        ) : isCompletenessUnknown ? (
          <Badge
            variant="warning"
            className="ml-auto text-[10px] px-1.5 py-0 gap-1"
            title="Collector did not report truncation metadata; additional error groups may exist on the server."
          >
            <AlertTriangle className="h-2.5 w-2.5" />
            Completeness unknown
          </Badge>
        ) : isGroupListTruncated ? (
          <span className="ml-auto text-[11px] text-muted-foreground">
            Showing top {ERROR_GROUPS_LIMIT.toLocaleString()} groups
          </span>
        ) : null}
      </div>

      {kpiSummary ? (
        <p className="mb-3 text-xs text-muted-foreground">
          Server counts; distinct counts may be approximate.
        </p>
      ) : hasErrorGroupsData ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {isCompletenessUnknown
            ? "KPI totals based on loaded error groups only; collector did not report truncation metadata so totals may be incomplete."
            : "KPI totals based on loaded error groups."}
        </p>
      ) : null}

      {trendsFailed ? (
        <StatusBanner
          variant="warning"
          className="mb-3 py-2 px-3 rounded-lg text-xs"
          title="Trend data unavailable"
          description="Trend query failed; sparklines and trend-derived last seen / regression checks are withheld."
        />
      ) : trendsTruncated ? (
        <StatusBanner
          variant="warning"
          className="mb-3 py-2 px-3 rounded-lg text-xs"
          title="Trend data incomplete"
          description={`Trend query hit the ${ERROR_TRENDS_LIMIT.toLocaleString()}-bucket limit; sparklines and trend-derived last seen / regression checks are suppressed to avoid incomplete data. Filter by service or narrow the time range.`}
        />
      ) : trendsUnknownCompleteness ? (
        <StatusBanner
          variant="warning"
          className="mb-3 py-2 px-3 rounded-lg text-xs"
          title="Trend completeness unknown"
          description="Collector did not report trend truncation metadata; sparklines and trend-derived last seen / regression checks are withheld."
        />
      ) : null}

      {triageQuery.isError && (
        <StatusBanner
          variant="warning"
          className="mb-3 py-2 px-3 rounded-lg text-xs"
          title="Shared triage state unavailable"
          description={
            triageUnsupported
              ? "Collector does not support shared error triage; showing default unresolved status."
              : `Failed to load shared triage state (${errorMessage(triageQuery.error)}); showing default unresolved status.`
          }
        />
      )}

      {/* 3. Status Filter Tab Bar & Service Filter */}
      <div className="border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Error triage status" className="flex items-center gap-5">
          {(
            [
              { id: "unresolved", label: "Unresolved", count: tabCounts.unresolved },
              { id: "ignored", label: "Ignored", count: tabCounts.ignored },
              { id: "resolved", label: "Resolved", count: tabCounts.resolved },
              { id: "all", label: "All", count: tabCounts.all },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 pt-1 border-b-2 text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? "border-primary text-primary font-semibold"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        <div className="pb-2">
          <Select
            aria-label="Filter by service"
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="h-7 px-2.5 bg-card border border-border rounded-md text-xs text-foreground"
          >
            <option value="all">All Services</option>
            {servicesList.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {/* 4. Main Split Workspace: High-Density Error Triage Table + Right Slide-Over Drawer */}
      <div className="flex-1 flex min-h-0 relative mt-1">
        <div
          className={`flex-1 min-w-0 overflow-x-auto ${selectedGroup ? "lg:pr-[440px]" : ""}`}
        >
          {groupsQuery.isLoading ? (
            <div className="mt-4 p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
              Loading error groups…
            </div>
          ) : groupsQuery.isError ? (
            <StatusBanner
              variant="error"
              className="mt-4 p-12 text-center rounded-xl"
              title="Failed to load error groups"
              description={errorMessage(groupsQuery.error)}
            />
          ) : filteredGroups.length === 0 ? (
            <div className="mt-4 p-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-card/40">
              {search.trim().length > 0
                ? "No error groups matching search query."
                : isCompletenessUnknown
                  ? "No error groups returned, but collector did not report truncation metadata so results may be incomplete."
                  : errorGroups.length === 0
                    ? "No error events recorded in the selected time range."
                    : "No error groups matching the current filters."}
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-background z-10 border-b border-border">
                <tr>
                  <th className="py-2 pr-3 pl-2 text-[11px] font-medium text-muted-foreground">
                    Issue
                  </th>
                  <th className="py-2 px-3 text-[11px] font-medium text-muted-foreground w-28">
                    Trend
                  </th>
                  <th className="py-2 px-3 text-[11px] font-medium text-muted-foreground w-20 text-right">
                    Events
                  </th>
                  <th className="py-2 px-3 text-[11px] font-medium text-muted-foreground w-32">
                    Assignee
                  </th>
                  <th className="py-2 pl-2 pr-2 text-[11px] font-medium text-muted-foreground w-20 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredGroups.map((group) => {
                  const isSelected = selectedFingerprint === group.fingerprint;
                  const isResolved = group.triage.status === "resolved";
                  const isIgnored = group.triage.status === "ignored";

                  return (
                    <tr
                      key={group.fingerprint}
                      onClick={() => handleSelectGroup(group)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-primary/10 border-l-2 border-l-primary"
                          : "hover:bg-accent/30"
                      }`}
                    >
                      <td className="py-2.5 pl-2 pr-3 min-w-0">
                        <button
                          type="button"
                          aria-label={`${group.error_type} in ${group.service}`}
                          aria-expanded={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectGroup(group);
                          }}
                          className="w-full text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                            <Badge variant="secondary" className="font-mono text-[10px] px-1.5 py-0">
                              {group.service}
                            </Badge>
                            <Badge
                              variant="destructive"
                              className="font-mono text-[10px] px-1.5 py-0"
                            >
                              {group.error_code}
                            </Badge>
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {group.error_type}
                            </span>
                            {group.triage.isRegressed && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 bg-amber-500/15 border-amber-500/40 text-amber-400"
                              >
                                Regressed
                              </Badge>
                            )}
                            {activeTab === "all" && isResolved && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              >
                                Resolved
                              </Badge>
                            )}
                            {activeTab === "all" && isIgnored && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 text-muted-foreground"
                              >
                                Ignored
                              </Badge>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground truncate max-w-md">
                            {group.message_pattern}
                            {group.last_seen && (
                              <span className="ml-2 opacity-70">
                                · Last: {formatUtcTime(group.last_seen)}
                              </span>
                            )}
                          </p>
                        </button>
                      </td>

                      <td className="py-2.5 px-3">
                        {trendsQuery.isLoading ? (
                          <div
                            role="status"
                            aria-label="Loading error volume trend"
                            className="h-5 w-16 animate-pulse rounded bg-muted"
                          />
                        ) : trendsFailed ? (
                          <span
                            aria-label="Trend unavailable"
                            title="Trend query failed; sparklines and trend-derived timestamps are unavailable."
                            className="text-[11px] font-mono text-muted-foreground"
                          >
                            Unavailable
                          </span>
                        ) : trendsTruncated || trendsUnknownCompleteness ? (
                          <span
                            aria-label="Trend incomplete"
                            title={
                              trendsTruncated
                                ? "Trend query was truncated; sparkline withheld to avoid incomplete volume data."
                                : "Collector did not report trend truncation metadata; sparkline withheld."
                            }
                            className="text-[11px] font-mono text-status-warning"
                          >
                            Incomplete
                          </span>
                        ) : (
                          <Sparkline buckets={group.sparkline} />
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {group.count.toLocaleString()}
                      </td>

                      <td className="py-2.5 px-3">
                        {group.triage.assignee ? (
                          <div className="flex items-center gap-1.5">
                            <span className="w-5 h-5 rounded-full bg-primary/15 border border-primary/35 text-primary text-[10px] font-medium flex items-center justify-center shrink-0">
                              {initialsForAssignee(group.triage.assignee)}
                            </span>
                            <span className="text-xs text-foreground truncate max-w-[96px]">
                              {group.triage.assignee}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Unassigned</span>
                        )}
                      </td>

                      <td className="py-2.5 pl-2 pr-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {isResolved ? (
                            <button
                              type="button"
                              aria-label={`Reopen ${group.error_type}`}
                              title="Reopen"
                              onClick={(e) => handleSetStatus(group, "unresolved", e)}
                              className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Resolve ${group.error_type}`}
                              title="Resolve"
                              onClick={(e) => handleSetStatus(group, "resolved", e)}
                              className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {isIgnored ? (
                            <button
                              type="button"
                              aria-label={`Unignore ${group.error_type}`}
                              title="Reopen"
                              onClick={(e) => handleSetStatus(group, "unresolved", e)}
                              className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Ignore ${group.error_type}`}
                              title="Ignore"
                              onClick={(e) => handleSetStatus(group, "ignored", e)}
                              className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* 5. Right Slide-Over Detail Drawer (~440px wide) */}
        {selectedGroup && (
          <aside
            aria-label="Error group details"
            className="w-full max-w-[440px] bg-card border-l border-border shadow-2xl absolute right-0 top-0 bottom-0 z-20 flex flex-col"
          >
            {/* Drawer Header */}
            <div className="p-4 border-b border-border shrink-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-mono text-sm font-semibold text-foreground truncate">
                  {selectedGroup.error_type}
                </h2>
                <button
                  type="button"
                  aria-label="Close error details"
                  onClick={() => {
                    setSelectedFingerprint(null);
                    setEditingAssignee(false);
                  }}
                  className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {selectedGroup.service}
                </Badge>
                <Badge variant="destructive" className="font-mono text-[10px]">
                  {selectedGroup.error_code}
                </Badge>
                {selectedGroup.triage.isRegressed && (
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-amber-500/15 border-amber-500/40 text-amber-400"
                  >
                    Regressed
                  </Badge>
                )}
                {selectedGroup.triage.status === "resolved" && (
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                  >
                    Resolved
                  </Badge>
                )}
                {selectedGroup.triage.status === "ignored" && (
                  <Badge variant="outline" className="text-[10px] text-muted-foreground">
                    Ignored
                  </Badge>
                )}
              </div>

              {/* Action Controls */}
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                {selectedGroup.triage.status === "resolved" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updateTriage.isPending}
                    onClick={() => handleSetStatus(selectedGroup, "unresolved")}
                    className="h-7 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reopen
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updateTriage.isPending}
                    onClick={() => handleSetStatus(selectedGroup, "resolved")}
                    className="h-7 text-xs gap-1"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Resolve
                  </Button>
                )}

                {selectedGroup.triage.status === "ignored" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updateTriage.isPending}
                    onClick={() => handleSetStatus(selectedGroup, "unresolved")}
                    className="h-7 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reopen
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updateTriage.isPending}
                    onClick={() => handleSetStatus(selectedGroup, "ignored")}
                    className="h-7 text-xs gap-1"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Ignore
                  </Button>
                )}

                {editingAssignee ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveAssignee(selectedGroup, assigneeDraft);
                    }}
                    className="ml-auto flex items-center gap-1"
                  >
                    <Input
                      aria-label="Assignee handle"
                      value={assigneeDraft}
                      onChange={(e) => setAssigneeDraft(e.target.value)}
                      placeholder="@teammate"
                      className="h-7 w-28 text-xs font-mono"
                      autoFocus
                    />
                    <Button type="submit" size="sm" className="h-7 px-2 text-xs">
                      Save
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Cancel assignee edit"
                      onClick={() => setEditingAssignee(false)}
                      className="h-7 px-1.5 text-xs"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </form>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAssigneeDraft(selectedGroup.triage.assignee);
                      setEditingAssignee(true);
                    }}
                    className="ml-auto h-7 text-xs gap-1.5"
                  >
                    {selectedGroup.triage.assignee ? (
                      <>
                        <span className="w-4 h-4 rounded-full bg-primary/20 text-primary text-[9px] flex items-center justify-center">
                          {initialsForAssignee(selectedGroup.triage.assignee)}
                        </span>
                        <span>Assignee: {selectedGroup.triage.assignee}</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Assign</span>
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* Occurrence Selector */}
            <div className="px-4 py-2.5 border-b border-border bg-muted/20 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                {samplesQuery.isLoading ? (
                  <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Loading recent occurrences…
                  </span>
                ) : occurrences.length > 0 ? (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-foreground">
                      {safeOccurrenceIdx === 0
                        ? "Latest occurrence"
                        : `Occurrence #${safeOccurrenceIdx + 1}`}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      · {formatUtcTime(activeOccurrence?.timestamp)}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Last seen · {formatUtcTime(selectedGroup.last_seen)}
                  </span>
                )}
              </div>

              {occurrences.length > 1 && (
                <Select
                  aria-label="Select sample occurrence"
                  value={safeOccurrenceIdx}
                  onChange={(e) => setSelectedOccurrenceIdx(Number(e.target.value))}
                  className="h-6 px-1.5 bg-background border border-border rounded text-[11px] font-mono text-foreground"
                >
                  {occurrences.map((occ, idx) => (
                    <option key={occ.event_id || idx} value={idx}>
                      #{idx + 1} · {formatUtcTime(occ.timestamp)}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            {/* Sample Stack Trace & Metadata */}
            <div className="flex-1 p-4 overflow-y-auto flex flex-col gap-3 min-h-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Sample Stack Trace
                </span>
                {activeOccurrence?.error_stack && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(e) => {
                      void handleCopy(activeOccurrence.error_stack!, selectedGroup.fingerprint, e);
                    }}
                    className="h-6 px-2 text-[11px] gap-1"
                  >
                    {copiedKey === selectedGroup.fingerprint ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy
                  </Button>
                )}
              </div>

              {samplesQuery.isLoading ? (
                <div className="p-4 rounded-lg bg-muted/30 border border-border text-xs text-muted-foreground font-mono animate-pulse">
                  Fetching sample stack trace…
                </div>
              ) : samplesQuery.isError ? (
                <div className="p-3 rounded-lg border border-destructive/30 bg-destructive/5 text-xs text-destructive">
                  Failed to load sample occurrences: {errorMessage(samplesQuery.error)}
                </div>
              ) : activeOccurrence ? (
                <div className="shrink-0 bg-background border border-border rounded-lg p-3 font-mono text-[11px] overflow-x-auto leading-relaxed space-y-2">
                  <div className="text-red-400 font-medium break-words">
                    {activeOccurrence.error_message}
                  </div>
                  {activeOccurrence.error_stack ? (
                    <pre className="text-muted-foreground whitespace-pre-wrap break-words">
                      {activeOccurrence.error_stack}
                    </pre>
                  ) : (
                    <p className="text-muted-foreground italic">
                      No stack trace attached to this occurrence.
                    </p>
                  )}
                </div>
              ) : (
                <div className="bg-background border border-border rounded-lg p-3 font-mono text-[11px] text-muted-foreground">
                  {selectedGroup.message_pattern}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono text-muted-foreground">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider opacity-70">
                    First Seen
                  </span>
                  <span>{formatUtcTime(selectedGroup.first_seen)}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wider opacity-70">
                    Last Seen
                  </span>
                  <span>{formatUtcTime(selectedGroup.last_seen)}</span>
                </div>
              </div>
              <div className="text-[11px] font-mono text-muted-foreground break-all">
                <span className="opacity-70">Fingerprint: </span>
                <code>{selectedGroup.fingerprint}</code>
              </div>
            </div>

            {/* Footer Action Row */}
            <div className="p-4 border-t border-border bg-card flex flex-col gap-2 shrink-0">
              <div className="flex items-center gap-2">
                {activeOccurrence?.trace_id && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/traces?trace_id=${encodeURIComponent(activeOccurrence.trace_id!)}`,
                      )
                    }
                    className="flex-1 h-8 text-xs gap-1.5"
                  >
                    <Activity className="h-3.5 w-3.5 text-primary" />
                    <span>View Trace</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {truncateTraceId(activeOccurrence.trace_id)}
                    </span>
                  </Button>
                )}

                {activeOccurrence?.incident_id ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/incidents?incident_id=${encodeURIComponent(
                          activeOccurrence.incident_id!,
                        )}`,
                      )
                    }
                    className={`${
                      activeOccurrence?.trace_id ? "" : "flex-1"
                    } h-8 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white`}
                  >
                    <BrainCircuit className="h-3.5 w-3.5" />
                    <span>Cortex RCA</span>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled
                    title="Cortex RCA requires an incident_id on the error event"
                    className={`${
                      activeOccurrence?.trace_id ? "" : "flex-1"
                    } h-8 text-xs gap-1.5`}
                  >
                    <BrainCircuit className="h-3.5 w-3.5" />
                    <span>Cortex RCA</span>
                  </Button>
                )}
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  navigate(
                    `/explore?q=${encodeURIComponent(
                      buildErrorExploreQuery(
                        selectedGroup.service,
                        selectedGroup.raw_error_type ?? undefined,
                        selectedGroup.raw_error_code ?? undefined,
                      ),
                    )}`,
                  )
                }
                className="w-full h-8 text-xs gap-1.5"
              >
                <Compass className="h-3.5 w-3.5" />
                <span>Query Events in Explore</span>
              </Button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
