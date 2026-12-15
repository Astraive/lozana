import { useQuery, useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { queryLqlEvents, getTraceEvents, getRecentEvents, getEventsOverTime, getTopServices, getTopErrors, getErrorSummary, getErrorKpiSummary, getErrorEvents, getEventById, getDistinctServices } from "@/lib/api/events";
import { getCollectorHealth, getCollectorVersion } from "@/lib/api/collector";
import { getIncidentsList, getServiceGraph } from "@/lib/api/cortex";
import { isAbortError } from "@/lib/api/errors";
import type { CortexReconstruction, ServiceGraph } from "@/types/cortex";
import type { QueryResult, CollectorHealth, CollectorVersion } from "@/types/event";
import { scopedQueryKey } from "@/lib/query-client";
import { resolveAutoRefreshInterval, toRefetchInterval, type TimeRange } from "@/lib/time-range";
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
    queryFn: ({ signal }) => queryLqlEvents(query, parameters, limit, connection, { signal }),
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
  });
}

export function useInfiniteQueryEvents(
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  pageSize = 1000,
  enabled = true,
  connection?: string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey("events", "lql-infinite", query, parameters, pageSize, connection);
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
      lastPage.has_more && lastPage.next_cursor ? lastPage.next_cursor : undefined,
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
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

export function useErrorSummary(refetchInterval?: number | false) {
  const queryKey = useScopedQueryKey("events", "error-summary");
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorSummary(signal),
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
      lastPage.has_more && lastPage.next_cursor ? lastPage.next_cursor : undefined,
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
  });
}

export function useErrorKpiSummary(
  timeRange?: TimeRange | string,
  refetchInterval?: number | false,
) {
  const queryKey = useScopedQueryKey(
    "events",
    "errors-kpi-summary",
    ...(timeRange !== undefined ? [timeRange] : []),
  );
  const effectiveRefetchInterval = useAutoRefreshInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorKpiSummary(timeRange, signal),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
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

export function useDistinctServices() {
  const queryKey = useScopedQueryKey("events", "distinct-services");
  return useQuery<string[]>({
    queryKey,
    queryFn: ({ signal }) => getDistinctServices(signal),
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

export function useServiceGraph(service: string, depth = 2) {
  const queryKey = useScopedQueryKey("cortex", "service-graph", service, depth);
  return useQuery<ServiceGraph>({
    queryKey,
    queryFn: ({ signal }) => getServiceGraph(service, depth, signal),
    enabled: Boolean(service),
    staleTime: 30_000,
  });
}

export function useIncidentsList(limit = 20, enabled = true) {
  const queryKey = useScopedQueryKey("cortex", "incidents", limit);
  return useQuery<{ incidents: CortexReconstruction[] }>({
    queryKey,
    queryFn: ({ signal }) => getIncidentsList(limit, signal),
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
