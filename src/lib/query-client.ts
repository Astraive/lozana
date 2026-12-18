import { QueryClient } from "@tanstack/react-query";
import { isAbortError } from "./api/errors";

export const QUERY_CACHE_GC_TIME_MS = 60_000;
export const MAX_QUERY_CACHE_ENTRIES = 100;

export function attachQueryCacheEviction(
  client: QueryClient,
  maxEntries = MAX_QUERY_CACHE_ENTRIES
): () => void {
  const cache = client.getQueryCache();
  let isEvicting = false;

  return cache.subscribe((event) => {
    if (isEvicting) return;
    if (event.type !== "added" && event.type !== "observerRemoved") return;

    const allQueries = cache.getAll();
    if (allQueries.length <= maxEntries) return;

    const excess = allQueries.length - maxEntries;
    const inactiveQueries = allQueries
      .filter(
        (query) =>
          query.getObserversCount() === 0 &&
          (event.type !== "added" || query !== event.query)
      )
      .sort((a, b) => {
        const aTime = Math.max(a.state.dataUpdatedAt, a.state.errorUpdatedAt);
        const bTime = Math.max(b.state.dataUpdatedAt, b.state.errorUpdatedAt);
        return aTime - bTime;
      });

    if (inactiveQueries.length === 0) return;

    isEvicting = true;
    try {
      const toEvict = Math.min(excess, inactiveQueries.length);
      for (let i = 0; i < toEvict; i++) {
        cache.remove(inactiveQueries[i]);
      }
    } finally {
      isEvicting = false;
    }
  });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: QUERY_CACHE_GC_TIME_MS,
      retry: (failureCount, error) => !isAbortError(error) && failureCount < 2,
      refetchOnWindowFocus: false,
    },
  },
});

attachQueryCacheEviction(queryClient, MAX_QUERY_CACHE_ENTRIES);

const scopeInvalidationListeners = new Set<() => void>();

export function onScopeInvalidation(listener: () => void): () => void {
  scopeInvalidationListeners.add(listener);
  return () => {
    scopeInvalidationListeners.delete(listener);
  };
}

export function removeScopeQueries(): void {
  void queryClient.cancelQueries({ queryKey: ["scope"] });
  queryClient.removeQueries({ queryKey: ["scope"] });
  for (const listener of scopeInvalidationListeners) {
    listener();
  }
}

export function scopedQueryKey(scopeRevision: number, ...parts: readonly unknown[]): readonly unknown[] {
  return ["scope", scopeRevision, ...parts];
}
