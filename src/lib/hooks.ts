import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  queryLqlEvents,
  getTraceEvents,
  getRecentEvents,
  getEventsOverTime,
  getTopServices,
  getTopErrors,
  getErrorSummary,
  getErrorEvents,
  getErrorGroups,
  getErrorTrends,
  getErrorGroupSamples,
  getErrorGroupTriage,
  updateErrorGroupTriage,
  getEventById,
  getDistinctServices,
  type ErrorGroupSampleFilter,
  type UpdateErrorGroupTriagePayload,
} from "@/lib/api/events";
import type { ErrorGroupTriageRecord } from "@/lib/errors/error-groups";
import { DEFAULT_TIME_RANGE, type TimeRange } from "@/lib/time-range";
import { getCollectorHealth, getCollectorVersion } from "@/lib/api/collector";
import { getIncidentsList, getServiceGraph } from "@/lib/api/cortex";
import type { CortexReconstruction, ServiceGraph } from "@/types/cortex";
import type { QueryResult, CollectorHealth } from "@/types/event";
import { scopedQueryKey } from "@/lib/query-client";
import { resolveAutoRefreshInterval } from "@/lib/time-range";
import { useAppStore } from "@/stores/app.store";

function useScopedQueryKey(...parts: readonly unknown[]): readonly unknown[] {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  return scopedQueryKey(scopeRevision, ...parts);
}

export function toRefetchInterval(seconds: number): number | false {
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : false;
}

export function useAutoRefreshInterval(override?: number | false): number | false {
  const autoRefreshInterval = useAppStore((state) => state.autoRefreshInterval);
  const timeRange = useAppStore((state) => state.timeRange);
  return resolveAutoRefreshInterval(autoRefreshInterval, timeRange, override);
}

// ── Events ─────────────────────────────────────────────────────────────────

export function useQueryEvents(
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  limit = 1000,
  enabled = true,
  connection?: string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey("events", "lql", query, parameters, limit, connection);
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => queryLqlEvents(query, parameters, limit, connection),
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
  });
}

export function useRecentEvents(limit = 50) {
  const queryKey = useScopedQueryKey("events", "recent", limit);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getRecentEvents(limit),
    refetchInterval,
    staleTime: 5_000,
  });
}

export function useEventsOverTime(intervalMinutes = 5, hours = 24) {
  const queryKey = useScopedQueryKey("events", "over-time", intervalMinutes, hours);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getEventsOverTime(intervalMinutes, hours),
    refetchInterval,
    staleTime: 15_000,
  });
}

export function useTopServices(limit = 10) {
  const queryKey = useScopedQueryKey("events", "top-services", limit);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTopServices(limit),
    refetchInterval,
    staleTime: 15_000,
  });
}

export function useTopErrors(limit = 10) {
  const queryKey = useScopedQueryKey("events", "top-errors", limit);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTopErrors(limit),
    refetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorSummary() {
  const queryKey = useScopedQueryKey("events", "error-summary");
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: getErrorSummary,
    refetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorEvents(limit = 100) {
  const queryKey = useScopedQueryKey("events", "errors", limit);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getErrorEvents(limit),
    refetchInterval,
    staleTime: 5_000,
  });
}

export function useErrorGroups(timeRange: TimeRange = DEFAULT_TIME_RANGE, limit = 200) {
  const queryKey = useScopedQueryKey("events", "error-groups", timeRange, limit);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getErrorGroups(timeRange, limit),
    refetchInterval,
    staleTime: 10_000,
  });
}

export function useErrorTrends(timeRange: TimeRange = DEFAULT_TIME_RANGE) {
  const queryKey = useScopedQueryKey("events", "error-trends", timeRange);
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getErrorTrends(timeRange),
    refetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorGroupSamples(
  filter: ErrorGroupSampleFilter | null,
  timeRange: TimeRange = DEFAULT_TIME_RANGE,
  limit = 10,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "error-group-samples",
    filter?.service ?? "",
    filter?.errorType ?? "",
    filter?.errorCode ?? "",
    timeRange,
    limit,
  );
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getErrorGroupSamples(filter!, timeRange, limit),
    enabled: filter !== null,
    staleTime: 15_000,
  });
}

export function useErrorGroupTriage() {
  const queryKey = useScopedQueryKey("error-groups", "triage");
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<Record<string, ErrorGroupTriageRecord>>({
    queryKey,
    queryFn: getErrorGroupTriage,
    refetchInterval,
    staleTime: 10_000,
  });
}

export function useUpdateErrorGroupTriage() {
  const queryClient = useQueryClient();
  const queryKey = useScopedQueryKey("error-groups", "triage");
  return useMutation({
    mutationFn: ({
      fingerprint,
      payload,
    }: {
      fingerprint: string;
      payload: UpdateErrorGroupTriagePayload;
    }) => updateErrorGroupTriage(fingerprint, payload),
    onSuccess: (updatedRecord) => {
      queryClient.setQueryData<Record<string, ErrorGroupTriageRecord>>(
        queryKey,
        (previous) => ({
          ...(previous ?? {}),
          [updatedRecord.fingerprint]: updatedRecord,
        }),
      );
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useEventById(eventId: string) {
  const queryKey = useScopedQueryKey("events", "by-id", eventId);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getEventById(eventId),
    enabled: eventId.length > 0,
    staleTime: 60_000,
  });
}

export function useDistinctServices() {
  const queryKey = useScopedQueryKey("events", "distinct-services");
  return useQuery<string[]>({
    queryKey,
    queryFn: getDistinctServices,
    staleTime: 30_000,
  });
}

// ── Traces ─────────────────────────────────────────────────────────────────

export function useTraceEvents(traceId: string) {
  const queryKey = useScopedQueryKey("traces", traceId);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTraceEvents(traceId),
    enabled: traceId.length > 0,
    staleTime: 60_000,
  });
}

// ── Collector ──────────────────────────────────────────────────────────────

export function useCollectorHealth() {
  const queryKey = useScopedQueryKey("collector", "health");
  return useQuery<CollectorHealth>({
    queryKey,
    queryFn: getCollectorHealth,
    refetchInterval: 10_000,
    staleTime: 5_000,
    retry: 3,
    retryDelay: 2000,
  });
}

export function useCollectorVersion() {
  const queryKey = useScopedQueryKey("collector", "version");
  return useQuery<{ version: string; build: string }>({
    queryKey,
    queryFn: getCollectorVersion,
    staleTime: 300_000,
  });
}

export function useServiceGraph(service: string, depth = 2) {
  const queryKey = useScopedQueryKey("cortex", "service-graph", service, depth);
  return useQuery<ServiceGraph>({
    queryKey,
    queryFn: () => getServiceGraph(service, depth),
    enabled: Boolean(service),
    staleTime: 30_000,
  });
}

export function useIncidentsList(limit = 20, enabled = true) {
  const queryKey = useScopedQueryKey("cortex", "incidents", limit);
  return useQuery<{ incidents: CortexReconstruction[] }>({
    queryKey,
    queryFn: () => getIncidentsList(limit),
    enabled,
    staleTime: 30_000,
  });
}

// ── LQL Query ──────────────────────────────────────────────────────────────

export function useLqlQuery() {
  return useMutation({
    mutationFn: async ({
      query,
      parameters = {},
      limit = 1000,
      connection,
    }: {
      query: string;
      parameters?: Record<string, { type?: string; value: unknown }>;
      limit?: number;
      connection?: string;
    }) => queryLqlEvents(query, parameters, limit, connection),
  });
}
