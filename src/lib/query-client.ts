import { QueryClient } from "@tanstack/react-query";
import { isAbortError } from "./api/errors";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (failureCount, error) => !isAbortError(error) && failureCount < 2,
      refetchOnWindowFocus: false,
    },
  },
});

export function removeScopeQueries(): void {
  void queryClient.cancelQueries({ queryKey: ["scope"] });
  queryClient.removeQueries({ queryKey: ["scope"] });
}

export function scopedQueryKey(scopeRevision: number, ...parts: readonly unknown[]): readonly unknown[] {
  return ["scope", scopeRevision, ...parts];
}
