import { useQuery, useMutation } from "@tanstack/react-query";
import { queryLqlEvents, getTraceEvents, getRecentEvents, getEventsOverTime, getTopServices, getTopErrors, getErrorEvents, getEventById } from "@/lib/api/events";
import { getCollectorHealth, getCollectorVersion } from "@/lib/api/collector";
import { getServiceGraph } from "@/lib/api/cortex";
import { isAbortError } from "@/lib/api/errors";
import type { ServiceGraph } from "@/types/cortex";
import type { QueryResult, CollectorHealth } from "@/types/event";
import { scopedQueryKey } from "@/lib/query-client";
import { useAppStore } from "@/stores/app.store";

function useScopedQueryKey(...parts: readonly unknown[]): readonly unknown[] {
  const scopeRevision = useAppStore((state) => state.queryScopeRevision);
  return scopedQueryKey(scopeRevision, ...parts);
}

// ── Events ─────────────────────────────────────────────────────────────────

export function useQueryEvents(
  query: string,
  parameters: Record<string, { type?: string; value: unknown }> = {},
  limit = 1000,
  enabled = true,
  connection?: string,
  refetchInterval: number | false = false,
) {
  const queryKey = useScopedQueryKey("events", "lql", query, parameters, limit, connection);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => queryLqlEvents(query, parameters, limit, connection, signal),
    enabled: enabled && query.trim().length > 0,
    staleTime: 30_000,
    refetchInterval,
  });
}

export function useRecentEvents(limit = 50) {
  const queryKey = useScopedQueryKey("events", "recent", limit);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getRecentEvents(limit, signal),
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}

export function useEventsOverTime(intervalMinutes = 5, hours = 24) {
  const queryKey = useScopedQueryKey("events", "over-time", intervalMinutes, hours);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getEventsOverTime(intervalMinutes, hours, signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useTopServices(limit = 10) {
  const queryKey = useScopedQueryKey("events", "top-services", limit);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTopServices(limit, signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useTopErrors(limit = 10) {
  const queryKey = useScopedQueryKey("events", "top-errors", limit);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTopErrors(limit, signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useErrorEvents(limit = 100) {
  const queryKey = useScopedQueryKey("events", "errors", limit);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getErrorEvents(limit, signal),
    refetchInterval: 15_000,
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

// ── Traces ─────────────────────────────────────────────────────────────────

export function useTraceEvents(traceId: string) {
  const queryKey = useScopedQueryKey("traces", traceId);
  return useQuery<QueryResult>({
    queryKey,
    queryFn: ({ signal }) => getTraceEvents(traceId, signal),
    enabled: traceId.length > 0,
    staleTime: 60_000,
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
  return useQuery<{ version: string; build: string }>({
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
