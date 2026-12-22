import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { isAbortError } from "@/lib/api/errors";
import { mergePaginatedQueryRows } from "@/lib/events/pagination";
import { useAppStore } from "@/stores/app.store";
import { EMPTY_TAB_EXECUTION, useQueryStore } from "@/stores/query.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import {
  shouldSyncUrlQuery,
  shouldOpenNewTabForQuery,
  resolveQueryError,
  type QueryErrorDisplay,
} from "@/lib/page-logic";
import { timeRangeEquals, type TimeRange } from "@/lib/time-range";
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

const EMPTY_COLUMNS: string[] = [];

export interface UseExploreControllerOptions {
  urlQuery: string;
  activeDatabaseConnection: string;
  timeRange?: TimeRange;
  initialTimeRange?: TimeRange;
  runTabId?: string;
  getDraftQuery?: () => string;
  onSyncUrlQuery: (query: string) => void;
  onScopeReset?: () => void;
}

export interface ExploreController {
  resolvedTabId: string;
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
  executeQuery: (
    overrideQuery?: string,
    rangeOverride?: TimeRange,
    connectionOverride?: string,
  ) => void;
  autoRefreshQuery: () => void;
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
  initialTimeRange,
  runTabId,
  getDraftQuery,
  onSyncUrlQuery,
  onScopeReset,
}: UseExploreControllerOptions): ExploreController {
  const queryScopeRevision = useAppStore((state) => state.queryScopeRevision);
  const tabs = useQueryStore((state) => state.tabs);
  const activeTabId = useQueryStore((state) => state.activeTabId);
  const tabExecution = useQueryStore((state) => state.tabExecution);
  const addTab = useQueryStore((state) => state.addTab);
  const updateActiveTabQuery = useQueryStore((state) => state.updateActiveTabQuery);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const resolvedTabId = activeTab?.id ?? activeTabId;
  const activeQuery = activeTab?.query ?? "from events | limit 100";
  const currentExecution = tabExecution[resolvedTabId] ?? EMPTY_TAB_EXECUTION;
  const executionRevision = currentExecution.requestSeq;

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

  const getDraftQueryRef = useRef(getDraftQuery);
  const onScopeResetRef = useRef(onScopeReset);
  const onSyncUrlQueryRef = useRef(onSyncUrlQuery);
  useEffect(() => {
    getDraftQueryRef.current = getDraftQuery;
    onScopeResetRef.current = onScopeReset;
    onSyncUrlQueryRef.current = onSyncUrlQuery;
  }, [getDraftQuery, onScopeReset, onSyncUrlQuery]);

  const executeScopedTabQuery = useCallback(
    (
      tabId: string,
      rawQuery: string,
      rangeOverride?: TimeRange,
      limit = 1000,
      connectionOverride?: string,
    ) => {
      const store = useQueryStore.getState();
      const targetTab = store.tabs.find((t) => t.id === tabId);
      const trimmed = rawQuery.trim();
      const rawConnection =
        connectionOverride !== undefined
          ? connectionOverride
          : (targetTab?.connection ?? useAppStore.getState().activeDatabaseConnection ?? "");
      const connection = rawConnection.trim();
      if (!trimmed) {
        void store.executeTabQuery(tabId, "", connection);
        return;
      }
      const effectiveRange = rangeOverride ?? timeRange ?? useAppStore.getState().timeRange;
      const scoped = effectiveRange
        ? applyTimeRangeToLql(trimmed, effectiveRange)
        : { query: trimmed, parameters: {} };
      void store.executeTabQuery(
        tabId,
        scoped.query,
        connection,
        limit,
        scoped.parameters,
        trimmed,
        effectiveRange,
      );
    },
    [timeRange],
  );

  // Keep the active tab aligned with navigation state (?q= or runTabId) and run
  // the initial active tab once on mount if it has not been executed yet.
  const lastSyncedUrlQueryRef = useRef<string | null>(null);
  const handledRunTabIdRef = useRef<string | null>(null);
  const hasAutoRunInitialRef = useRef(false);

  useEffect(() => {
    const effectiveRange = initialTimeRange ?? timeRange ?? useAppStore.getState().timeRange;
    if (runTabId && runTabId !== handledRunTabIdRef.current) {
      handledRunTabIdRef.current = runTabId;
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const targetTab = store.tabs.find((t) => t.id === runTabId);
      if (targetTab) {
        store.setActiveTabId(targetTab.id);
        executeScopedTabQuery(targetTab.id, targetTab.query, effectiveRange);
      }
      return;
    }

    if (shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) {
      lastSyncedUrlQueryRef.current = urlQuery;
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const currentTab = store.tabs.find((t) => t.id === store.activeTabId);
      if (shouldOpenNewTabForQuery(currentTab, urlQuery)) {
        const newTabId = addTab(urlQuery);
        executeScopedTabQuery(newTabId, urlQuery, effectiveRange);
      } else {
        updateActiveTabQuery(urlQuery);
        executeScopedTabQuery(store.activeTabId, urlQuery, effectiveRange);
      }
      return;
    }

    if (!hasAutoRunInitialRef.current) {
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      if (effectiveRange) {
        store.invalidateTimeRangeExecutions(effectiveRange);
      }
      const tabId = store.activeTabId;
      const exec = store.getTabExecution(tabId);
      const initial = store.getActiveQuery().trim();
      if (exec.status === "idle" && initial) {
        executeScopedTabQuery(tabId, initial, effectiveRange);
      }
    }
  }, [urlQuery, runTabId, initialTimeRange, timeRange, addTab, updateActiveTabQuery, executeScopedTabQuery]);

  // Re-run only the active tab when connection/query scope changes while mounted.
  // All tabs' cached results and in-flight requests are already cleared by useQueryStore.
  const lastQueryScopeRevisionRef = useRef(queryScopeRevision);
  useEffect(() => {
    if (lastQueryScopeRevisionRef.current === queryScopeRevision) return;
    lastQueryScopeRevisionRef.current = queryScopeRevision;

    onScopeResetRef.current?.();

    const store = useQueryStore.getState();
    const tabId = store.activeTabId;
    const current = (getDraftQueryRef.current?.() ?? store.getActiveQuery()).trim();
    if (current) {
      executeScopedTabQuery(tabId, current);
    }
  }, [queryScopeRevision, executeScopedTabQuery]);

  // Re-run only the active tab's last submitted query when global timeRange changes while mounted,
  // and invalidate all tabs' cached results from the previous time range so inactive tabs never
  // display stale rows under the new global range.
  const lastTimeRangeRef = useRef<TimeRange | undefined>(initialTimeRange ?? timeRange);
  useEffect(() => {
    if (!timeRange) return;
    if (lastTimeRangeRef.current && timeRangeEquals(lastTimeRangeRef.current, timeRange)) {
      return;
    }
    lastTimeRangeRef.current = timeRange;

    const store = useQueryStore.getState();
    const currentTab = store.tabs.find((t) => t.id === store.activeTabId) ?? store.tabs[0];
    const tabId = currentTab?.id ?? store.activeTabId;
    const exec = store.getTabExecution(tabId);
    const submitted = exec.submittedQuery.trim();
    const limit = exec.limit ?? 1000;
    const submittedConnection = exec.connection ?? "";

    store.invalidateTimeRangeExecutions();

    if (submitted) {
      executeScopedTabQuery(tabId, submitted, timeRange, limit, submittedConnection);
    }
  }, [timeRange, executeScopedTabQuery]);

  const cancelQuery = useCallback(() => {
    useQueryStore.getState().cancelTabExecution(resolvedTabId);
  }, [resolvedTabId]);

  const executeQuery = useCallback(
    (overrideQuery?: string, rangeOverride?: TimeRange, connectionOverride?: string) => {
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const current = (overrideQuery ?? store.getActiveQuery()).trim();
      if (!current) {
        executeScopedTabQuery(tabId, "", rangeOverride, 1000, connectionOverride);
        return;
      }

      lastSyncedUrlQueryRef.current = current;
      onSyncUrlQueryRef.current(current);
      executeScopedTabQuery(tabId, current, rangeOverride, 1000, connectionOverride);
    },
    [executeScopedTabQuery],
  );

  const rerunSubmittedQuery = useCallback(() => {
    const store = useQueryStore.getState();
    const currentTab = store.tabs.find((t) => t.id === store.activeTabId) ?? store.tabs[0];
    const tabId = currentTab?.id ?? store.activeTabId;
    const exec = store.getTabExecution(tabId);
    const submitted = exec.submittedQuery.trim();
    if (!submitted) {
      return;
    }
    executeScopedTabQuery(tabId, submitted, timeRange, exec.limit ?? 1000, exec.connection ?? "");
  }, [timeRange, executeScopedTabQuery]);

  const retryQuery = useCallback(() => {
    rerunSubmittedQuery();
  }, [rerunSubmittedQuery]);

  const refetchQuery = useCallback(() => {
    rerunSubmittedQuery();
  }, [rerunSubmittedQuery]);

  const autoRefreshQuery = useCallback(() => {
    const appState = useAppStore.getState();
    const effectiveRange = timeRange ?? appState.timeRange;
    if (effectiveRange && effectiveRange.type !== "relative") {
      return;
    }
    const store = useQueryStore.getState();
    const activeTab = store.tabs.find((t) => t.id === store.activeTabId) ?? store.tabs[0];
    const tabId = activeTab?.id ?? store.activeTabId;
    const exec = store.getTabExecution(tabId);
    if (exec.status === "running" || exec.isFetchingNextPage) {
      return;
    }
    const submitted = exec.submittedQuery.trim();
    if (!submitted) {
      return;
    }
    const connection = exec.connection ?? "";
    const scoped = effectiveRange
      ? applyTimeRangeToLql(submitted, effectiveRange)
      : { query: submitted, parameters: {} };
    void store.executeTabQuery(
      tabId,
      scoped.query,
      connection,
      exec.limit ?? 1000,
      scoped.parameters,
      submitted,
      effectiveRange,
    );
  }, [timeRange]);

  const fetchNextPage = useCallback(() => {
    return useQueryStore.getState().fetchNextTabPage(resolvedTabId);
  }, [resolvedTabId]);

  const retryNextPage = useCallback(() => {
    return useQueryStore.getState().fetchNextTabPage(resolvedTabId);
  }, [resolvedTabId]);

  const submittedQuery = currentExecution.submittedQuery;
  const isFetchingNextPage = Boolean(currentExecution.isFetchingNextPage);
  const isFetching = currentExecution.status === "running" || isFetchingNextPage;
  const isError =
    currentExecution.status === "error" && !isAbortError(currentExecution.error);
  const pages = useMemo(() => {
    if (isError) return undefined;
    if (currentExecution.pages && currentExecution.pages.length > 0) {
      return currentExecution.pages;
    }
    return currentExecution.data ? [currentExecution.data] : undefined;
  }, [isError, currentExecution.pages, currentExecution.data]);
  const hasLoadedPages = Boolean(pages && pages.length > 0);
  const latestPage = hasLoadedPages && pages ? pages[pages.length - 1] : undefined;
  const isLoading = currentExecution.status === "running" && !hasLoadedPages;
  const isNextPageError = Boolean(
    currentExecution.nextPageError && hasLoadedPages && !isAbortError(currentExecution.nextPageError),
  );
  const queryEnabled = Boolean(submittedQuery) || currentExecution.status !== "idle";

  const submittedConnection = currentExecution.connection ?? activeDatabaseConnection;
  const resultScopeKey = useMemo(
    () =>
      computeExploreResultScopeKey({
        query: `${resolvedTabId}:${submittedQuery}`,
        connection: submittedConnection,
        timeRange,
        queryScopeRevision,
        executionRevision,
        queryEnabled,
      }),
    [
      resolvedTabId,
      submittedQuery,
      submittedConnection,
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
    if (isError || !pages || pages.length === 0) return EMPTY_COLUMNS;
    if (pages.length === 1) return pages[0]?.columns ?? EMPTY_COLUMNS;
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
  const queryErrorDisplay = useMemo(
    () => resolveQueryError(isError ? currentExecution.error : null),
    [isError, currentExecution.error],
  );
  const nextPageErrorDisplay = useMemo(
    () => resolveQueryError(isNextPageError ? currentExecution.nextPageError : null),
    [isNextPageError, currentExecution.nextPageError],
  );
  const errorMessage = queryErrorDisplay?.messages[0];
  const nextPageErrorMessage = isNextPageError
    ? (nextPageErrorDisplay?.messages[0] ?? "Failed to load next page")
    : undefined;
  const hasNextPage = Boolean(latestPage?.has_more === true && latestPage.next_cursor);
  const status = getExploreResultStatus({
    enabled: queryEnabled,
    isLoading,
    isFetching,
    isError,
    hasData: hasLoadedPages,
  });

  return {
    resolvedTabId,
    activeQuery,
    submittedQuery,
    executedQuery: currentExecution.executedQuery ?? submittedQuery,
    queryEnabled,
    executionRevision,
    status,
    isFetching,
    isLoading,
    isError,
    queryError: currentExecution.error,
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
    canLoadMore: !isError && hasNextPage,
    limitApplied: latestPage?.limit_applied ?? 1000,
    isFetchingNextPage,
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
    autoRefreshQuery,
    cancelQuery,
    retryQuery,
    refetchQuery,
    toggleDiffEvent,
    clearDiffEvents,
    isSelectedForDiff,
  };
}
