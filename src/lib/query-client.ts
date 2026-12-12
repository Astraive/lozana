import { QueryClient } from "@tanstack/react-query";
import { LqlQueryError, isAbortError } from "@/lib/api/errors";

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (error instanceof LqlQueryError && error.status >= 400 && error.status < 500) {
    return false;
  }
  return failureCount < 2;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: shouldRetryQuery,
      refetchOnWindowFocus: false,
    },
  },
});

export function removeScopeQueries(): void {
  queryClient.removeQueries({ queryKey: ["scope"] });
}

export function scopedQueryKey(scopeRevision: number, ...parts: readonly unknown[]): readonly unknown[] {
  return ["scope", scopeRevision, ...parts];
}
