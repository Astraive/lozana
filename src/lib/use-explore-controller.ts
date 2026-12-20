import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { infiniteQueryEventsKey, useInfiniteQueryEvents } from "@/lib/hooks";
import { isAbortError } from "@/lib/api/errors";
import { mergePaginatedQueryRows } from "@/lib/events/pagination";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import {
  shouldSyncUrlQuery,
  shouldOpenNewTabForQuery,
  resolveQueryError,
  type QueryErrorDisplay,
} from "@/lib/page-logic";
import type { TimeRange } from "@/lib/time-range";
import type { QueryResultCompleteness } from "@/types/event";
import {
  canExportRows,
  computeExploreResultScopeKey,
  getExploreResultStatus,
  getExploreRowKey,
  isEventInDiff,
  scopeDiffSelectionToRows,
  scopeSelectedEventToRows,
  toggleDiffSelection,
  type DiffToggleAction,
  type ExploreResultStatus,
  type ExploreRow,
} from "@/lib/explore-state";

export interface UseExploreControllerOptions {
  urlQuery: string;
  activeDatabaseConnection: string;
  timeRange?: TimeRange;
  onSyncUrlQuery: (query: string) => void;
}

export interface ExploreController {
  activeQuery: string;
  submittedQuery: string;
  executedQuery: string;
  queryEnabled: boolean;
  executionRevision: number;
  status: ExploreResultStatus;
  isFetching: boolean;
  isLoading: boolean;
  isError: boolean;
  queryError: unknown;
  isNextPageError: boolean;
  queryErrorDisplay: QueryErrorDisplay | null;
  errorMessage: string | undefined;
  nextPageErrorMessage: string | undefined;
  durationMs: number | undefined;
  rows: Record<string, unknown>[];
  columns: string[];
  pageCount: number;
  isOffsetPaginated: boolean;
  hasMore: boolean;
  completeness: QueryResultCompleteness;
  isCompletenessUnknown: boolean;
  isIncomplete: boolean;
  canLoadMore: boolean;
  limitApplied: number;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
  retryNextPage: () => Promise<unknown>;
  exportDisabled: boolean;
  selectedEvent: ExploreRow | null;
  selectedEventKey: string | undefined;
  drawerOpen: boolean;
  diffEvents: ExploreRow[];
  diffModalOpen: boolean;
  canOpenDiff: boolean;
  setSelectedEvent: (event: ExploreRow | null) => void;
  setDrawerOpen: (open: boolean) => void;
  setDiffModalOpen: (open: boolean) => void;
  executeQuery: (overrideQuery?: string) => void;
  cancelQuery: () => void;
  retryQuery: () => void;
  refetchQuery: () => void;
  toggleDiffEvent: (event: ExploreRow) => DiffToggleAction;
  clearDiffEvents: () => void;
  isSelectedForDiff: (event: ExploreRow | null) => boolean;
}

export function useExploreController({
  urlQuery,
  activeDatabaseConnection,
  timeRange,
  onSyncUrlQuery,
}: UseExploreControllerOptions): ExploreController {
  const queryClient = useQueryClient();
  const queryScopeRevision = useAppStore((state) => state.queryScopeRevision);
  const {
    addTab,
    updateActiveTabQuery,
    addHistoryEntry,
    cacheAttributesFromRows,
    getActiveQuery,
  } = useQueryStore();
  const activeQuery = getActiveQuery();

  const initialQuery = (urlQuery || activeQuery).trim();
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [queryEnabled, setQueryEnabled] = useState(Boolean(initialQuery));
  const [executionRevision, setExecutionRevision] = useState(initialQuery ? 1 : 0);

  const [selectionState, setSelectionState] = useState<{
    scopeRevision: number;
    event: ExploreRow | null;
    drawerOpen: boolean;
  }>({
    scopeRevision: 0,
    event: null,
    drawerOpen: false,
  });
  const [diffState, setDiffState] = useState<{
    scopeRevision: number;
    events: ExploreRow[];
    modalOpen: boolean;
  }>({
    scopeRevision: 0,
    events: [],
    modalOpen: false,
  });

  // Scope LQL with the active global time range at execution time without
  // mutating the raw query text inside the Monaco editor.
  const scopedExecution = useMemo(
    () =>
      timeRange
        ? applyTimeRangeToLql(submittedQuery, timeRange)
        : { query: submittedQuery, parameters: {} },
    [submittedQuery, timeRange],
  );

  const activeConnection = activeDatabaseConnection || undefined;

  const queryResult = useInfiniteQueryEvents(
    scopedExecution.query,
    scopedExecution.parameters,
    1000,
    queryEnabled,
    activeConnection,
  );

  // Keep the active tab aligned with a query supplied by navigation, but only
  // when the URL actually changes. Reacting to activeQuery here clobbers a
  // newly switched/created tab with the stale URL value.
  const lastSyncedUrlQueryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) return;
    lastSyncedUrlQueryRef.current = urlQuery;
    const storeState = useQueryStore.getState();
    const activeTab = storeState.tabs.find((t) => t.id === storeState.activeTabId);
    if (shouldOpenNewTabForQuery(activeTab, urlQuery)) {
      addTab(urlQuery);
    } else {
      updateActiveTabQuery(urlQuery);
    }
    setSubmittedQuery(urlQuery.trim());
    setQueryEnabled(true);
    setExecutionRevision((rev) => rev + 1);
  }, [urlQuery, addTab, updateActiveTabQuery]);

  const refetchRef = useRef(queryResult.refetch);
  const fetchNextPageRef = useRef(queryResult.fetchNextPage);
  const submittedQueryRef = useRef(submittedQuery);
  const queryEnabledRef = useRef(queryEnabled);
  const scopedExecutionRef = useRef(scopedExecution);
  const queryScopeRevisionRef = useRef(queryScopeRevision);
  const activeConnectionRef = useRef(activeConnection);
  useEffect(() => {
    refetchRef.current = queryResult.refetch;
    fetchNextPageRef.current = queryResult.fetchNextPage;
    submittedQueryRef.current = submittedQuery;
    queryEnabledRef.current = queryEnabled;
    scopedExecutionRef.current = scopedExecution;
    queryScopeRevisionRef.current = queryScopeRevision;
    activeConnectionRef.current = activeConnection;
  }, [
    queryResult.refetch,
    queryResult.fetchNextPage,
    submittedQuery,
    queryEnabled,
    scopedExecution,
    queryScopeRevision,
    activeConnection,
  ]);

  const cancelQuery = useCallback(() => {
    const activeScoped = scopedExecutionRef.current;
    if (!activeScoped.query.trim()) return;
    void queryClient.cancelQueries({
      queryKey: infiniteQueryEventsKey(
        queryScopeRevisionRef.current,
        activeScoped.query,
        activeScoped.parameters,
        1000,
        activeConnectionRef.current,
      ),
      exact: true,
    });
  }, [queryClient]);

  const executeQuery = useCallback(
    (overrideQuery?: string) => {
      const current = (overrideQuery ?? getActiveQuery()).trim();
      if (!current) {
        queryEnabledRef.current = false;
        setQueryEnabled(false);
        return;
      }

      setExecutionRevision((rev) => rev + 1);
      lastSyncedUrlQueryRef.current = current;
      onSyncUrlQuery(current);

      if (current === submittedQueryRef.current && queryEnabledRef.current) {
        void refetchRef.current?.({ cancelRefetch: true });
        return;
      }

      cancelQuery();
      submittedQueryRef.current = current;
      queryEnabledRef.current = true;
      setSubmittedQuery(current);
      setQueryEnabled(true);
    },
    [cancelQuery, getActiveQuery, onSyncUrlQuery],
  );

  const retryQuery = useCallback(() => {
    executeQuery(submittedQuery || getActiveQuery());
  }, [executeQuery, getActiveQuery, submittedQuery]);

  const refetchQuery = useCallback(() => {
    void refetchRef.current?.();
  }, []);

  const fetchNextPage = useCallback(() => {
    return fetchNextPageRef.current?.() ?? Promise.resolve();
  }, []);

  const retryNextPage = useCallback(() => {
    return fetchNextPageRef.current?.() ?? Promise.resolve();
  }, []);

  const pages = queryResult.data?.pages;
  const hasLoadedPages = Boolean(pages && pages.length > 0);
  const latestPage = hasLoadedPages && pages ? pages[pages.length - 1] : undefined;
  const isNextPageError = Boolean(
    queryResult.isFetchNextPageError && hasLoadedPages && !isAbortError(queryResult.error),
  );
  const isError = queryResult.isError && !isAbortError(queryResult.error) && !isNextPageError;

  // Record history once per completed query execution (including refetches).
  const lastRecordedTimestampRef = useRef<string>("");
  useEffect(() => {
    if (!queryEnabled || !submittedQuery) return;
    if (queryResult.isSuccess && pages && pages.length > 0 && queryResult.dataUpdatedAt > 0) {
      if (pages.length === 1) {
        const stamp = `ok:${submittedQuery}:${queryResult.dataUpdatedAt}`;
        if (lastRecordedTimestampRef.current !== stamp) {
          lastRecordedTimestampRef.current = stamp;
          addHistoryEntry({
            query: submittedQuery,
            durationMs: pages[0]?.duration_ms || 0,
            rowCount: pages[0]?.rows?.length || 0,
          });
        }
      }
      if (
        latestPage?.rows?.length &&
        useAppStore.getState().queryScopeRevision === queryScopeRevision
      ) {
        cacheAttributesFromRows(latestPage.rows, queryScopeRevision);
      }
    } else if (
      isError &&
      queryResult.errorUpdatedAt > 0
    ) {
      const stamp = `err:${submittedQuery}:${queryResult.errorUpdatedAt}`;
      if (lastRecordedTimestampRef.current === stamp) return;
      lastRecordedTimestampRef.current = stamp;
      addHistoryEntry({
        query: submittedQuery,
        durationMs: 0,
        rowCount: 0,
        error: queryResult.error?.message || "Execution error",
      });
    }
  }, [
    addHistoryEntry,
    cacheAttributesFromRows,
    isError,
    latestPage,
    pages,
    queryEnabled,
    queryScopeRevision,
    queryResult.dataUpdatedAt,
    queryResult.error,
    queryResult.errorUpdatedAt,
    queryResult.isSuccess,
    submittedQuery,
  ]);

  const resultScopeKey = useMemo(
    () =>
      computeExploreResultScopeKey({
        query: scopedExecution.query,
        parameters: scopedExecution.parameters,
        connection: activeDatabaseConnection,
        timeRange,
        queryScopeRevision,
        executionRevision,
        queryEnabled,
      }),
    [
      scopedExecution.query,
      scopedExecution.parameters,
      activeDatabaseConnection,
      timeRange,
      queryScopeRevision,
      executionRevision,
      queryEnabled,
    ],
  );

  const merged = useMemo(
    () => mergePaginatedQueryRows(isError ? undefined : pages),
    [isError, pages],
  );
  const rows = merged.rows;
  const columns: string[] = useMemo(() => {
    if (isError || !pages || pages.length === 0) return [];
    const cols = new Set<string>();
    for (const page of pages) {
      for (const col of page.columns) {
        cols.add(col);
      }
    }
    return Array.from(cols);
  }, [isError, pages]);

  // Track a monotonic revision across all scope transitions so A -> B -> A
  // scope changes always invalidate and clear previous comparison and drawer selections.
  const [scopeTracker, setScopeTracker] = useState<{
    scopeKey: string;
    revision: number;
  }>(() => ({
    scopeKey: resultScopeKey,
    revision: 0,
  }));

  let activeScopeRevision = scopeTracker.revision;
  if (scopeTracker.scopeKey !== resultScopeKey) {
    activeScopeRevision = scopeTracker.revision + 1;
    setScopeTracker({
      scopeKey: resultScopeKey,
      revision: activeScopeRevision,
    });
    setSelectionState({
      scopeRevision: activeScopeRevision,
      event: null,
      drawerOpen: false,
    });
    setDiffState({
      scopeRevision: activeScopeRevision,
      events: [],
      modalOpen: false,
    });
  } else if (isError) {
    if (selectionState.event !== null || selectionState.drawerOpen) {
      setSelectionState({
        scopeRevision: activeScopeRevision,
        event: null,
        drawerOpen: false,
      });
    }
    if (diffState.events.length > 0 || diffState.modalOpen) {
      setDiffState({
        scopeRevision: activeScopeRevision,
        events: [],
        modalOpen: false,
      });
    }
  }

  const selectedEvent = useMemo(() => {
    if (
      selectionState.scopeRevision !== activeScopeRevision ||
      !selectionState.event ||
      isError ||
      !queryEnabled
    ) {
      return null;
    }
    return scopeSelectedEventToRows(selectionState.event, rows);
  }, [
    activeScopeRevision,
    isError,
    queryEnabled,
    rows,
    selectionState.event,
    selectionState.scopeRevision,
  ]);

  const drawerOpen =
    selectionState.scopeRevision === activeScopeRevision &&
    selectionState.drawerOpen &&
    selectedEvent !== null;

  const setSelectedEvent = useCallback(
    (event: ExploreRow | null) => {
      setSelectionState((prev) => ({
        scopeRevision: activeScopeRevision,
        event,
        drawerOpen:
          event === null
            ? false
            : prev.scopeRevision === activeScopeRevision
              ? prev.drawerOpen
              : false,
      }));
    },
    [activeScopeRevision],
  );

  const setDrawerOpen = useCallback(
    (open: boolean) => {
      setSelectionState((prev) => ({
        scopeRevision: activeScopeRevision,
        event: prev.scopeRevision === activeScopeRevision ? prev.event : null,
        drawerOpen: open,
      }));
    },
    [activeScopeRevision],
  );

  const diffEvents = useMemo(() => {
    if (diffState.scopeRevision !== activeScopeRevision || isError || !queryEnabled) {
      return [];
    }
    return scopeDiffSelectionToRows(diffState.events, rows);
  }, [activeScopeRevision, diffState.events, diffState.scopeRevision, isError, queryEnabled, rows]);

  const diffModalOpen =
    diffState.scopeRevision === activeScopeRevision &&
    diffState.modalOpen &&
    diffEvents.length >= 2;

  const setDiffModalOpen = useCallback(
    (open: boolean) => {
      setDiffState((prev) => ({
        scopeRevision: activeScopeRevision,
        events: prev.scopeRevision === activeScopeRevision ? prev.events : [],
        modalOpen: open,
      }));
    },
    [activeScopeRevision],
  );

  const toggleDiffEvent = useCallback(
    (event: ExploreRow): DiffToggleAction => {
      const result = toggleDiffSelection(diffEvents, event);
      setDiffState((prev) => ({
        scopeRevision: activeScopeRevision,
        events: result.nextEvents,
        modalOpen:
          prev.scopeRevision === activeScopeRevision && result.nextEvents.length >= 2
            ? prev.modalOpen
            : false,
      }));
      return result.action;
    },
    [activeScopeRevision, diffEvents],
  );

  const clearDiffEvents = useCallback(() => {
    setDiffState({
      scopeRevision: activeScopeRevision,
      events: [],
      modalOpen: false,
    });
  }, [activeScopeRevision]);

  const isSelectedForDiff = useCallback(
    (event: ExploreRow | null) => (event ? isEventInDiff(diffEvents, event) : false),
    [diffEvents],
  );
  const rawErrorDisplay = useMemo(
    () => resolveQueryError(queryResult.error),
    [queryResult.error],
  );
  const queryErrorDisplay = isError ? rawErrorDisplay : null;
  const errorMessage = queryErrorDisplay?.messages[0];
  const nextPageErrorMessage = isNextPageError
    ? (rawErrorDisplay?.messages[0] ?? "Failed to load next page")
    : undefined;
  const status = getExploreResultStatus({
    enabled: queryEnabled,
    isLoading: queryResult.isLoading,
    isFetching: queryResult.isFetching,
    isError,
    hasData: hasLoadedPages,
  });

  return {
    activeQuery,
    submittedQuery,
    executedQuery: scopedExecution.query,
    queryEnabled,
    executionRevision,
    status,
    isFetching: queryResult.isFetching,
    isLoading: queryResult.isLoading,
    isError,
    queryError: queryResult.error,
    isNextPageError,
    queryErrorDisplay,
    errorMessage,
    nextPageErrorMessage,
    durationMs: isError ? undefined : latestPage?.duration_ms,
    rows,
    columns,
    pageCount: merged.pageCount,
    isOffsetPaginated: merged.isOffsetPaginated,
    hasMore: merged.hasMore,
    completeness: merged.completeness,
    isCompletenessUnknown: merged.isCompletenessUnknown,
    isIncomplete: merged.isIncomplete || isNextPageError,
    canLoadMore: !isError && Boolean(queryResult.hasNextPage),
    limitApplied: latestPage?.limit_applied ?? 1000,
    isFetchingNextPage: queryResult.isFetchingNextPage,
    fetchNextPage,
    retryNextPage,
    exportDisabled: !canExportRows(rows, isError),
    selectedEvent,
    selectedEventKey: selectedEvent ? getExploreRowKey(selectedEvent) : undefined,
    drawerOpen,
    diffEvents,
    diffModalOpen,
    canOpenDiff: diffEvents.length >= 2,
    setSelectedEvent,
    setDrawerOpen,
    setDiffModalOpen,
    executeQuery,
    cancelQuery,
    retryQuery,
    refetchQuery,
    toggleDiffEvent,
    clearDiffEvents,
    isSelectedForDiff,
  };
}
