import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  queryLqlEvents,
  getTraceEvents,
  getRecentEvents,
  getEventsOverTime,
  getTopServices,
  getTopErrors,
  getErrorSummary,
  getErrorKpiSummary,
  getErrorEvents,
  getErrorGroups,
  getErrorTrends,
  getErrorGroupSamples,
  getErrorGroupTriage,
  updateErrorGroupTriage,
  getEventById,
  getDistinctServices,
  getDistinctEnvironments,
  type ErrorGroupSampleFilter,
  type UpdateErrorGroupTriagePayload,
} from "@/lib/api/events";
import type {
  ErrorGroupQueryParams,
  ErrorGroupTriageRecord,
  ErrorKpiQueryParams,
} from "@/lib/errors/error-groups";
import { getCollectorHealth, getCollectorSchema, getCollectorVersion } from "@/lib/api/collector";
import { getIncidentsList, getServiceGraph, type ListIncidentsOptions } from "@/lib/api/cortex";
import { isAbortError } from "@/lib/api/errors";
import type { CollectorSchema, CortexIncidentsListResponse, ServiceGraph } from "@/types/cortex";
import type { QueryResult, CollectorHealth, CollectorVersion } from "@/types/event";
import { scopedQueryKey, shouldRetryQuery } from "@/lib/query-client";
import {
  DEFAULT_TIME_RANGE,
  resolveAutoRefreshInterval,
  toRefetchInterval,
  type TimeRange,
} from "@/lib/time-range";
import { useAppStore } from "@/stores/app.store";

function useScopedQueryKey(...parts: readonly unknown[]): readonly unknown[] {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  return scopedQueryKey(scopeRevision, ...parts);
}

export { toRefetchInterval };

export function useAutoRefreshInterval(override?: number | false): number | false {
  const autoRefreshInterval = useAppStore((state) => state.autoRefreshInterval);
  const timeRange = useAppStore((state) => state.timeRange);
  return resolveAutoRefreshInterval(autoRefreshInterval, timeRange, override);
}

// ── Events ─────────────────────────────────────────────────────────────────

export function queryEventsKey(
  scopeRevision: number,
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  limit = 1000,
  connection?: string,
): readonly unknown[] {
  return scopedQueryKey(scopeRevision, "events", "lql", query, parameters, limit, connection);
}

export function useQueryEvents(
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  limit = 1000,
  enabled = true,
  connection?: string,
  refetchInterval?: number | false,
) {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  const queryKey = queryEventsKey(scopeRevision, query, parameters, limit, connection);
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => queryLqlEvents(query, parameters, limit, connection, { signal }),
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
  });
}

export function infiniteQueryEventsKey(
  scopeRevision: number,
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  pageSize = 1000,
  connection?: string,
): readonly unknown[] {
  return scopedQueryKey(scopeRevision, "events", "lql-infinite", query, parameters, pageSize, connection);
}

export function useInfiniteQueryEvents(
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  pageSize = 1000,
  enabled = true,
  connection?: string,
  refetchInterval?: number | false,
) {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  const queryKey = infiniteQueryEventsKey(scopeRevision, query, parameters, pageSize, connection);
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useInfiniteQuery<QueryResult>({
    queryKey,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      queryLqlEvents(query, parameters, pageSize, connection, {
        cursor: typeof pageParam === "string" && pageParam ? pageParam : undefined,
        pageSize,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.has_more === true && lastPage.next_cursor ? lastPage.next_cursor : undefined,
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
    retry: shouldRetryQuery,
  });
}

export function useRecentEvents(limit = 50, refetchInterval?: number | false) {
  const queryKey = useScopedQueryKey("events", "recent", limit);
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getRecentEvents(limit, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
  });
}

export function useEventsOverTime(
  timeRangeOrInterval?: TimeRange | string | number,
  hoursBackOrRefetch?: number | false,
  refetchInterval?: number | false,
) {
  const storeTimeRange = useAppStore((state) => state.timeRange);
  const isLegacyNumeric = typeof timeRangeOrInterval === "number";
  const effectiveTimeRange: TimeRange | string = isLegacyNumeric
    ? `${typeof hoursBackOrRefetch === "number" ? hoursBackOrRefetch : 24}h`
    : (timeRangeOrInterval ?? storeTimeRange);
  const binSize = isLegacyNumeric ? `${timeRangeOrInterval}m` : undefined;
  const effectiveOverride = isLegacyNumeric ? refetchInterval : hoursBackOrRefetch;
  const queryKey = useScopedQueryKey("events", "over-time", effectiveTimeRange, binSize);
  const effectiveRefetchInterval = useAutoRefreshInterval(effectiveOverride);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getEventsOverTime(effectiveTimeRange, binSize, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useTopServices(
  limit = 10,
  timeRange?: TimeRange | string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "top-services",
    limit,
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTopServices(limit, timeRange, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useDistinctServices() {
  const queryKey = useScopedQueryKey("events", "distinct-services");
  return useQuery<string[]>({
    queryKey,
    queryFn: ({ signal }) => getDistinctServices(signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useTopErrors(
  limit = 10,
  timeRange?: TimeRange | string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "top-errors",
    limit,
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTopErrors(limit, timeRange, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorSummary(
  timeRangeOrRefetch?: TimeRange | string | number | false,
  refetchInterval?: number | false,
) {
  const isRefetchOnly =
    timeRangeOrRefetch === undefined ||
    typeof timeRangeOrRefetch === "number" ||
    typeof timeRangeOrRefetch === "boolean";
  const timeRange = isRefetchOnly ? undefined : timeRangeOrRefetch;
  const effectiveOverride = isRefetchOnly ? timeRangeOrRefetch : refetchInterval;
  const queryKey = useScopedQueryKey(
    "events",
    "error-summary",
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(effectiveOverride);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorSummary(timeRange, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorEvents(
  limit = 100,
  timeRange?: TimeRange | string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "errors",
    limit,
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorEvents(limit, timeRange, { signal }),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
  });
}

export function useInfiniteErrorEvents(
  pageSize = 100,
  timeRange?: TimeRange | string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "errors-infinite",
    pageSize,
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useInfiniteQuery<QueryResult>({
    queryKey,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      getErrorEvents(pageSize, timeRange, {
        cursor: typeof pageParam === "string" && pageParam ? pageParam : undefined,
        pageSize,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.has_more === true && lastPage.next_cursor ? lastPage.next_cursor : undefined,
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
  });
}

export function useErrorKpiSummary(params: ErrorKpiQueryParams = {}) {
  const queryKey = useScopedQueryKey(
    "events",
    "errors-kpi-summary",
    params.timeRange ?? params.timeWindow ?? "24h",
    params.service ?? "",
    params.environment ?? "",
  );
  const refetchInterval = useAutoRefreshInterval();
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => getErrorKpiSummary(params, signal),
    refetchInterval,
    staleTime: 5_000,
  });
}

function normalizeErrorGroupHookParams(
  timeRangeOrParams: TimeRange | ErrorGroupQueryParams = DEFAULT_TIME_RANGE,
  limit = 200,
): ErrorGroupQueryParams {
  if (
    typeof timeRangeOrParams === "object" &&
    timeRangeOrParams !== null &&
    "type" in timeRangeOrParams &&
    (timeRangeOrParams.type === "relative" || timeRangeOrParams.type === "absolute")
  ) {
    return { timeRange: timeRangeOrParams, limit };
  }
  return {
    limit,
    ...(timeRangeOrParams as ErrorGroupQueryParams),
  };
}

export function useErrorGroups(
  timeRangeOrParams: TimeRange | ErrorGroupQueryParams = DEFAULT_TIME_RANGE,
  limit = 200,
) {
  const params = normalizeErrorGroupHookParams(timeRangeOrParams, limit);
  const queryKey = useScopedQueryKey(
    "events",
    "error-groups",
    params.timeRange ?? params.timeWindow ?? "24h",
    params.service ?? "",
    params.environment ?? "",
    params.limit ?? 200,
  );
  const refetchInterval = useAutoRefreshInterval();
  const { data, isLoading, isError, error } = useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorGroups(params, signal),
    refetchInterval,
    staleTime: 10_000,
  });
  const kpiQuery = useErrorKpiSummary(params);
  return {
    data,
    isLoading,
    isError,
    error,
    kpiSummary: kpiQuery.isError ? undefined : kpiQuery.data,
  };
}

function isTimeRangeParam(value: TimeRange | ErrorKpiQueryParams): value is TimeRange {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value.type === "relative" || value.type === "absolute")
  );
}

export function useErrorTrends(
  timeRangeOrParams: TimeRange | ErrorKpiQueryParams = DEFAULT_TIME_RANGE,
) {
  const params: ErrorKpiQueryParams = isTimeRangeParam(timeRangeOrParams)
    ? { timeRange: timeRangeOrParams }
    : timeRangeOrParams;
  const queryKey = useScopedQueryKey(
    "events",
    "error-trends",
    params.timeRange ?? params.timeWindow ?? "24h",
    params.service ?? "",
    params.environment ?? "",
  );
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorTrends(params, signal),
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
    filter?.errorType ?? null,
    filter?.errorCode ?? null,
    filter?.environment ?? "",
    timeRange,
    limit,
  );
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorGroupSamples(filter!, timeRange, limit, signal),
    enabled: filter !== null,
    staleTime: 15_000,
  });
}

export function useErrorGroupTriage() {
  const queryKey = useScopedQueryKey("error-groups", "triage");
  const refetchInterval = useAutoRefreshInterval();
  return useQuery<Record<string, ErrorGroupTriageRecord>>({
    queryKey,
    queryFn: ({ signal }) => getErrorGroupTriage(signal),
    refetchInterval,
    staleTime: 10_000,
  });
}

export function useUpdateErrorGroupTriage() {
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ scopeRevision: useAppStore.getState().queryScopeRevision }),
    mutationFn: ({
      fingerprint,
      payload,
    }: {
      fingerprint: string;
      payload: UpdateErrorGroupTriagePayload;
    }) => updateErrorGroupTriage(fingerprint, payload),
    onSuccess: (updatedRecord, _variables, context) => {
      const scopeRevision = context?.scopeRevision;
      if (
        scopeRevision === undefined ||
        useAppStore.getState().queryScopeRevision !== scopeRevision
      ) {
        return;
      }
      const queryKey = scopedQueryKey(scopeRevision, "error-groups", "triage");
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
    queryFn: ({ signal }) => getEventById(eventId, signal),
    enabled: eventId.length > 0,
    staleTime: 60_000,
  });
}

export function useDistinctEnvironments() {
  const queryKey = useScopedQueryKey("events", "distinct-environments");
  return useQuery<string[]>({
    queryKey,
    queryFn: ({ signal }) => getDistinctEnvironments(signal),
    staleTime: 30_000,
  });
}

// ── Traces ─────────────────────────────────────────────────────────────────

export function useTraceEvents(traceId: string, refetchInterval?: number | false) {
  const queryKey = useScopedQueryKey("traces", traceId);
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTraceEvents(traceId, signal),
    enabled: traceId.length > 0,
    staleTime: 60_000,
    refetchInterval: effectiveRefetchInterval,
  });
}

// ── Collector ──────────────────────────────────────────────────────────────

export function useCollectorHealth() {
  const queryKey = useScopedQueryKey("collector", "health");
  return useQuery<CollectorHealth>({
    queryKey,
    queryFn: ({ signal }) => getCollectorHealth(signal),
    refetchInterval: 10_000,
    staleTime: 5_000,
    retry: (failureCount, error) => !isAbortError(error) && failureCount < 3,
    retryDelay: 2000,
  });
}

export function useCollectorVersion() {
  const queryKey = useScopedQueryKey("collector", "version");
  return useQuery<CollectorVersion>({
    queryKey,
    queryFn: ({ signal }) => getCollectorVersion(signal),
    staleTime: 300_000,
  });
}

export function useCollectorSchema(connection?: string) {
  const queryKey = useScopedQueryKey("collector", "schema", connection ?? "");
  return useQuery<CollectorSchema>({
    queryKey,
    queryFn: ({ signal }) => getCollectorSchema(connection || undefined, signal),
    staleTime: 30_000,
    retry: (failureCount, error) => !isAbortError(error) && failureCount < 1,
  });
}

export function useServiceGraph(service: string, depth = 2) {
  const queryKey = useScopedQueryKey("cortex", "service-graph", service, depth);
  return useQuery<ServiceGraph>({
    queryKey,
    queryFn: ({ signal }) => getServiceGraph(service, depth, signal),
    enabled: Boolean(service),
    staleTime: 30_000,
  });
}

export function useIncidentsList(
  limitOrOptions: number | ListIncidentsOptions = 20,
  enabled = true
) {
  const queryKey = useScopedQueryKey("cortex", "incidents", limitOrOptions);
  return useQuery<CortexIncidentsListResponse>({
    queryKey,
    queryFn: ({ signal }) => getIncidentsList(limitOrOptions, signal),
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
      signal,
    }: {
      query: string;
      parameters?: Record<string, { type?: string; value: unknown }>;
      limit?: number;
      connection?: string;
      signal?: AbortSignal;
    }) => queryLqlEvents(query, parameters, limit, connection, signal),
  });
}
