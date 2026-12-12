import { useQuery, useMutation } from "@tanstack/react-query";
import { queryLqlEvents, getTraceEvents, getRecentEvents, getEventsOverTime, getTopServices, getTopErrors, getErrorEvents, getEventById, getDistinctServices } from "@/lib/api/events";
import { getCollectorHealth, getCollectorVersion } from "@/lib/api/collector";
import { getIncidentsList, getServiceGraph } from "@/lib/api/cortex";
import type { CortexReconstruction, ServiceGraph } from "@/types/cortex";
import type { QueryResult, CollectorHealth } from "@/types/event";
import { scopedQueryKey } from "@/lib/query-client";
import { toRefetchInterval } from "@/lib/time-range";
import { useAppStore } from "@/stores/app.store";

function useScopedQueryKey(...parts: readonly unknown[]): readonly unknown[] {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  return scopedQueryKey(scopeRevision, ...parts);
}

export { toRefetchInterval };

export function useAutoRefreshInterval(): number | false {
  const autoRefreshInterval = useAppStore((state) => state.autoRefreshInterval);
  return toRefetchInterval(autoRefreshInterval);
}

function useEffectiveRefetchInterval(override?: number | false): number | false {
  const autoRefreshInterval = useAppStore((state) => state.autoRefreshInterval);
  return toRefetchInterval(autoRefreshInterval, override);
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
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => queryLqlEvents(query, parameters, limit, connection),
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval: effectiveRefetchInterval,
  });
}

export function useRecentEvents(limit = 50, refetchInterval?: number | false) {
  const queryKey = useScopedQueryKey("events", "recent", limit);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getRecentEvents(limit),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
  });
}

export function useEventsOverTime(timeRange?: string, refetchInterval?: number | false) {
  const storeTimeRange = useAppStore((state) => state.timeRange);
  const effectiveTimeRange = timeRange ?? storeTimeRange;
  const queryKey = useScopedQueryKey("events", "over-time", effectiveTimeRange);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getEventsOverTime(effectiveTimeRange),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useTopServices(limit = 10, timeRange?: string, refetchInterval?: number | false) {
  const storeTimeRange = useAppStore((state) => state.timeRange);
  const effectiveTimeRange = timeRange ?? storeTimeRange;
  const queryKey = useScopedQueryKey("events", "top-services", limit, effectiveTimeRange);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTopServices(limit, effectiveTimeRange),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useTopErrors(limit = 10, timeRange?: string, refetchInterval?: number | false) {
  const storeTimeRange = useAppStore((state) => state.timeRange);
  const effectiveTimeRange = timeRange ?? storeTimeRange;
  const queryKey = useScopedQueryKey("events", "top-errors", limit, effectiveTimeRange);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTopErrors(limit, effectiveTimeRange),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 15_000,
  });
}

export function useErrorEvents(limit = 100, timeRange?: string, refetchInterval?: number | false) {
  const storeTimeRange = useAppStore((state) => state.timeRange);
  const effectiveTimeRange = timeRange ?? storeTimeRange;
  const queryKey = useScopedQueryKey("events", "errors", limit, effectiveTimeRange);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getErrorEvents(limit, effectiveTimeRange),
    refetchInterval: effectiveRefetchInterval,
    staleTime: 5_000,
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

export function useTraceEvents(traceId: string, refetchInterval?: number | false) {
  const queryKey = useScopedQueryKey("traces", traceId);
  const effectiveRefetchInterval = useEffectiveRefetchInterval(refetchInterval);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: () => getTraceEvents(traceId),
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
