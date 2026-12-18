import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useQueryEvents } from "@/lib/hooks";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { shouldSyncUrlQuery, resolveQueryError, type QueryErrorDisplay } from "@/lib/page-logic";
import type { TimeRange } from "@/lib/time-range";
import {
  canExportRows,
  computeExploreResultScopeKey,
  getExploreResultStatus,
  getExploreRowKey,
  isEventInDiff,
  scopeDiffSelectionToRows,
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
  queryEnabled: boolean;
  executionRevision: number;
  status: ExploreResultStatus;
  isFetching: boolean;
  isLoading: boolean;
  isError: boolean;
  queryErrorDisplay: QueryErrorDisplay | null;
  errorMessage: string | undefined;
  durationMs: number | undefined;
  rows: Record<string, unknown>[];
  columns: string[];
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
  const queryScopeRevision = useAppStore((state) => state.queryScopeRevision);
  const { updateActiveTabQuery, addHistoryEntry, cacheAttributesFromRows, getActiveQuery } =
    useQueryStore();
  const activeQuery = getActiveQuery();

  const initialQuery = urlQuery || activeQuery;
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [queryEnabled, setQueryEnabled] = useState(Boolean(initialQuery));
  const [executionRevision, setExecutionRevision] = useState(initialQuery ? 1 : 0);

  const [selectedEvent, setSelectedEvent] = useState<ExploreRow | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [diffState, setDiffState] = useState<{
    scopeKey: string;
    events: ExploreRow[];
    modalOpen: boolean;
  }>({
    scopeKey: "",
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

  const queryResult = useQueryEvents(
    scopedExecution.query,
    scopedExecution.parameters,
    1000,
    queryEnabled,
    activeDatabaseConnection || undefined,
  );

  // Keep the active tab aligned with a query supplied by navigation, but only
  // when the URL actually changes. Reacting to activeQuery here clobbers a
  // newly switched/created tab with the stale URL value.
  const lastSyncedUrlQueryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) return;
    lastSyncedUrlQueryRef.current = urlQuery;
    updateActiveTabQuery(urlQuery);
    setSubmittedQuery(urlQuery);
    setQueryEnabled(true);
  }, [urlQuery, updateActiveTabQuery]);

  const refetchRef = useRef(queryResult.refetch);
  const submittedQueryRef = useRef(submittedQuery);
  const queryEnabledRef = useRef(queryEnabled);
  useEffect(() => {
    refetchRef.current = queryResult.refetch;
    submittedQueryRef.current = submittedQuery;
    queryEnabledRef.current = queryEnabled;
  }, [queryResult.refetch, submittedQuery, queryEnabled]);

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
        void refetchRef.current?.();
        return;
      }

      submittedQueryRef.current = current;
      queryEnabledRef.current = true;
      setSubmittedQuery(current);
      setQueryEnabled(true);
    },
    [getActiveQuery, onSyncUrlQuery],
  );

  const retryQuery = useCallback(() => {
    executeQuery(submittedQuery || getActiveQuery());
  }, [executeQuery, getActiveQuery, submittedQuery]);

  const refetchQuery = useCallback(() => {
    void refetchRef.current?.();
  }, []);

  // Record history once per completed query execution (including refetches).
  const lastRecordedTimestampRef = useRef<string>("");
  useEffect(() => {
    if (!queryEnabled || !submittedQuery) return;
    if (queryResult.isSuccess && queryResult.data && queryResult.dataUpdatedAt > 0) {
      const stamp = `ok:${submittedQuery}:${queryResult.dataUpdatedAt}`;
      if (lastRecordedTimestampRef.current === stamp) return;
      lastRecordedTimestampRef.current = stamp;
      addHistoryEntry({
        query: submittedQuery,
        durationMs: queryResult.data.duration_ms || 0,
        rowCount: queryResult.data.rows?.length || 0,
      });
      if (queryResult.data.rows?.length) {
        cacheAttributesFromRows(queryResult.data.rows);
      }
    } else if (queryResult.isError && queryResult.errorUpdatedAt > 0) {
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
    queryEnabled,
    queryResult.data,
    queryResult.dataUpdatedAt,
    queryResult.error,
    queryResult.errorUpdatedAt,
    queryResult.isError,
    queryResult.isSuccess,
    submittedQuery,
  ]);

  const resultScopeKey = useMemo(
    () =>
      computeExploreResultScopeKey({
        query: scopedExecution.query,
        parameters: scopedExecution.parameters,
        connection: activeDatabaseConnection,
        queryScopeRevision,
        executionRevision,
        queryEnabled,
      }),
    [
      scopedExecution.query,
      scopedExecution.parameters,
      activeDatabaseConnection,
      queryScopeRevision,
      executionRevision,
      queryEnabled,
    ],
  );

  const isError = queryResult.isError;
  const rows: Record<string, unknown>[] = useMemo(
    () => (isError ? [] : (queryResult.data?.rows ?? [])),
    [isError, queryResult.data?.rows],
  );
  const columns: string[] = useMemo(
    () => (isError ? [] : (queryResult.data?.columns ?? [])),
    [isError, queryResult.data?.columns],
  );

  const diffEvents = useMemo(() => {
    if (diffState.scopeKey !== resultScopeKey || isError || !queryEnabled) {
      return [];
    }
    return scopeDiffSelectionToRows(diffState.events, rows);
  }, [diffState.events, diffState.scopeKey, isError, queryEnabled, resultScopeKey, rows]);

  const diffModalOpen =
    diffState.scopeKey === resultScopeKey && diffState.modalOpen && diffEvents.length >= 2;

  const setDiffModalOpen = useCallback(
    (open: boolean) => {
      setDiffState((prev) => ({
        scopeKey: resultScopeKey,
        events: prev.scopeKey === resultScopeKey ? prev.events : [],
        modalOpen: open,
      }));
    },
    [resultScopeKey],
  );

  const toggleDiffEvent = useCallback(
    (event: ExploreRow): DiffToggleAction => {
      const result = toggleDiffSelection(diffEvents, event);
      setDiffState((prev) => ({
        scopeKey: resultScopeKey,
        events: result.nextEvents,
        modalOpen:
          prev.scopeKey === resultScopeKey && result.nextEvents.length >= 2
            ? prev.modalOpen
            : false,
      }));
      return result.action;
    },
    [diffEvents, resultScopeKey],
  );

  const clearDiffEvents = useCallback(() => {
    setDiffState({
      scopeKey: resultScopeKey,
      events: [],
      modalOpen: false,
    });
  }, [resultScopeKey]);

  const isSelectedForDiff = useCallback(
    (event: ExploreRow | null) => (event ? isEventInDiff(diffEvents, event) : false),
    [diffEvents],
  );
  const queryErrorDisplay = useMemo(
    () => resolveQueryError(queryResult.error),
    [queryResult.error],
  );
  const errorMessage = queryErrorDisplay?.messages[0];
  const status = getExploreResultStatus({
    enabled: queryEnabled,
    isLoading: queryResult.isLoading,
    isFetching: queryResult.isFetching,
    isError,
    hasData: Boolean(queryResult.data),
  });

  return {
    activeQuery,
    submittedQuery,
    queryEnabled,
    executionRevision,
    status,
    isFetching: queryResult.isFetching,
    isLoading: queryResult.isLoading,
    isError,
    queryErrorDisplay,
    errorMessage,
    durationMs: isError ? undefined : queryResult.data?.duration_ms,
    rows,
    columns,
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
    retryQuery,
    refetchQuery,
    toggleDiffEvent,
    clearDiffEvents,
    isSelectedForDiff,
  };
}
