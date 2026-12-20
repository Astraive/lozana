import { lazy, Suspense, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections } from "@/lib/api/events";
import {
  canExportRows,
  getExploreResultStatus,
  getExploreRowKey,
  isEventInDiff,
  type ExploreRow,
} from "@/lib/explore-state";
import { isAbortError } from "@/lib/api/errors";
import { mergePaginatedQueryRows } from "@/lib/events/pagination";
import { shouldSyncUrlQuery, resolveQueryError } from "@/lib/page-logic";
import { useCollectorSchema } from "@/lib/hooks";
import {
  useQueryStore,
  orderTabs,
  getTabRuntime,
  isTabResultStale,
  type QueryTab,
} from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import { mergeCustomAttributes } from "@/lib/lql/completion-context";
import {
  analyzeQueryResultSchema,
  buildExploreBarData,
  buildExplorePieData,
  buildExploreTimeSeriesData,
  getDefaultChartConfig,
  getExploreViewAvailability,
  reconcileChartConfig,
  type ExploreChartConfig,
  type ExploreViewKey,
} from "@/lib/explore-schema";
import {
  LQL_MARKER_OWNER,
  computeLeadingTrimByteOffset,
  diagnosticsToMonacoMarkers,
  type LqlMonacoRange,
} from "@/lib/lql/diagnostics";
import {
  insertLqlFilter,
  applyLqlGroupByStage,
  extractLqlQueryChips,
  removeLqlStageAt,
  clearLqlFilterAndGroupStages,
} from "@/lib/lql/query-contract";
import {
  ExploreQueryEditor,
  type ExploreQueryEditorHandle,
} from "@/components/lql/ExploreQueryEditor";
import { DiagnosticsPanel } from "@/components/lql/DiagnosticsPanel";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import {
  parseTimeRangeFromSearchParams,
  timeRangeEquals,
  writeTimeRangeToSearchParams,
  type TimeRange,
} from "@/lib/time-range";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { AutoRefreshControl } from "@/components/common/AutoRefreshControl";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";
import { QueryHistoryDrawer } from "@/components/lql/QueryHistoryDrawer";
import { FacetSidebar } from "@/components/explorer/FacetSidebar";
import { ExploreChartToolbar } from "@/components/explorer/ExploreChartToolbar";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { VirtualizedJsonView } from "@/components/explorer/VirtualizedJsonView";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Terminal,
  History,
  Sparkles,
  Bookmark,
  Table as TableIcon,
  LineChart,
  BarChart2,
  PieChart as PieIcon,
  FileJson,
  Download,
  Share2,
  Plus,
  X,
  Pin,
  Split,
  MoreHorizontal,
  RefreshCw,
  Filter,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";

function buildExportFilename(ext: "csv" | "json"): string {
  return `loza-query-export-${Date.now()}.${ext}`;
}

const TimeSeriesChart = lazy(() =>
  import("@/components/charts/TimeSeriesChart").then((mod) => ({
    default: mod.TimeSeriesChart,
  }))
);
const BarChart = lazy(() =>
  import("@/components/charts/BarChart").then((mod) => ({
    default: mod.BarChart,
  }))
);
const PieChart = lazy(() =>
  import("@/components/charts/PieChart").then((mod) => ({
    default: mod.PieChart,
  }))
);

function ChartLoadingFallback() {
  return (
    <div className="flex h-[320px] items-center justify-center">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
    </div>
  );
}

export default function ExplorePage() {
  const [searchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";

  // Do not key the workspace on urlQuery: executing a query rewrites the URL,
  // which would remount the workspace and reset view state and Monaco on every run.
  return <ExploreWorkspace urlQuery={urlQuery} />;
}

function ExploreWorkspace({ urlQuery }: { urlQuery: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const activeDatabaseConnection = useAppStore((s) => s.activeDatabaseConnection);
  const queryScopeRevision = useAppStore((s) => s.queryScopeRevision);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);

  const tabs = useQueryStore((s) => s.tabs);
  const activeTabId = useQueryStore((s) => s.activeTabId);
  const tabRuntimes = useQueryStore((s) => s.tabRuntimes);
  const pinnedFacets = useQueryStore((s) => s.pinnedFacets);
  const cachedAttributes = useQueryStore((s) =>
    s.cachedAttributesRevision === queryScopeRevision ? s.cachedAttributes : undefined
  );
  const addTab = useQueryStore((s) => s.addTab);
  const closeTab = useQueryStore((s) => s.closeTab);
  const setActiveTabId = useQueryStore((s) => s.setActiveTabId);
  const updateActiveTabQuery = useQueryStore((s) => s.updateActiveTabQuery);
  const updateActiveTabView = useQueryStore((s) => s.updateActiveTabView);
  const updateActiveTabConnection = useQueryStore((s) => s.updateActiveTabConnection);
  const renameTab = useQueryStore((s) => s.renameTab);
  const pinTab = useQueryStore((s) => s.pinTab);
  const executeTabQuery = useQueryStore((s) => s.executeTabQuery);
  const fetchNextTabPage = useQueryStore((s) => s.fetchNextTabPage);
  const cancelTabQuery = useQueryStore((s) => s.cancelTabQuery);
  const setTabSelectedEvent = useQueryStore((s) => s.setTabSelectedEvent);
  const toggleTabDiffEvent = useQueryStore((s) => s.toggleTabDiffEvent);
  const clearTabDiffEvents = useQueryStore((s) => s.clearTabDiffEvents);
  const togglePinFacet = useQueryStore((s) => s.togglePinFacet);
  const orderedTabs = useMemo(() => orderTabs(tabs), [tabs]);
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const activeRuntime = getTabRuntime(tabRuntimes, activeTab.id);

  const activeQuery = activeTab.query;
  const activeView = activeTab.activeView ?? "table";
  const activeConnection = activeTab.connection ?? activeDatabaseConnection ?? "";

  const [isVisualMode, setIsVisualMode] = useState(false);

  // Inline tab rename state
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  // Drawers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(min-width: 1024px)");
    const updateViewport = (event: MediaQueryListEvent) => setIsDesktopViewport(event.matches);
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  const editorHandleRef = useRef<ExploreQueryEditorHandle | null>(null);
  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const [clearedRequestKey, setClearedRequestKey] = useState<string | null>(null);
  const currentRequestKey = `${activeTab.id}:${activeRuntime.requestScopeRevision}:${activeRuntime.requestGeneration}:${activeRuntime.requestSeq}`;
  const markersClearedByEdit = clearedRequestKey === currentRequestKey;

  const [databaseConnections, setDatabaseConnections] = useState<{ name: string; backend: string }[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    listDatabaseConnections(controller.signal)
      .then((connections) => {
        if (!controller.signal.aborted) setDatabaseConnections(connections);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setDatabaseConnections([]);
      });
    return () => {
      controller.abort();
    };
  }, [queryScopeRevision]);
  const lastSyncedUrlQueryRef = useRef<string | null>(null);

  // Synchronize global time range with URL search params without remounting Monaco.
  // Reads live store state via getState() so React StrictMode double-effects remain idempotent.
  useEffect(() => {
    const urlRange = parseTimeRangeFromSearchParams(searchParams);
    const current = useAppStore.getState().timeRange;
    if (urlRange) {
      if (!timeRangeEquals(current, urlRange)) {
        setTimeRange(urlRange);
      }
      return;
    }
    setSearchParams(
      (prev) => writeTimeRangeToSearchParams(prev, current),
      { replace: true },
    );
  }, [searchParams, setSearchParams, setTimeRange]);

  const handleCancel = useCallback(() => {
    cancelTabQuery(activeTab.id);
  }, [cancelTabQuery, activeTab.id]);

  const clearEditorMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (monaco && model) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  const runTabQueryImperative = useCallback(
    (
      tabId: string,
      queryText: string,
      connectionName: string,
      timeRangeOverride?: TimeRange
    ) => {
      const trimmed = queryText.trim();
      if (!trimmed) return;
      clearEditorMarkers();
      setDrawerOpen(false);
      setDiffModalOpen(false);
      const effectiveTimeRange = timeRangeOverride ?? useAppStore.getState().timeRange;
      lastSyncedUrlQueryRef.current = trimmed;
      setSearchParams((prev) => {
        const next = writeTimeRangeToSearchParams(prev, effectiveTimeRange);
        next.set("q", trimmed);
        return next;
      });
      void executeTabQuery(tabId, trimmed, connectionName, effectiveTimeRange);
    },
    [executeTabQuery, setSearchParams, clearEditorMarkers]
  );

  const handleTimeRangeChange = useCallback(
    (nextRange: TimeRange) => {
      setTimeRange(nextRange);
      setSearchParams(
        (prev) => writeTimeRangeToSearchParams(prev, nextRange),
        { replace: true },
      );
    },
    [setTimeRange, setSearchParams],
  );

  const prevTimeRangeRef = useRef(timeRange);
  useEffect(() => {
    if (timeRangeEquals(prevTimeRangeRef.current, timeRange)) return;
    prevTimeRangeRef.current = timeRange;
    const state = useQueryStore.getState();
    const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
    const currentRuntime = getTabRuntime(state.tabRuntimes, currentTab.id);
    setDrawerOpen(false);
    setDiffModalOpen(false);
    setTabSelectedEvent(currentTab.id, null);
    clearTabDiffEvents(currentTab.id);
    if (currentRuntime.submittedQuery !== null) {
      const effectiveConnection =
        currentTab.connection ?? useAppStore.getState().activeDatabaseConnection ?? "";
      void executeTabQuery(
        currentTab.id,
        currentRuntime.submittedQuery,
        effectiveConnection,
        timeRange
      );
    }
  }, [timeRange, executeTabQuery, setTabSelectedEvent, clearTabDiffEvents]);

  const prevQueryScopeRevisionRef = useRef(queryScopeRevision);
  useEffect(() => {
    if (prevQueryScopeRevisionRef.current === queryScopeRevision) return;
    prevQueryScopeRevisionRef.current = queryScopeRevision;
    setDrawerOpen(false);
    setDiffModalOpen(false);
  }, [queryScopeRevision]);

  const handleConnectionChange = useCallback(
    (nextConnection: string) => {
      updateActiveTabConnection(nextConnection);
      const state = useQueryStore.getState();
      const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
      const currentRuntime = getTabRuntime(state.tabRuntimes, currentTab.id);
      setDrawerOpen(false);
      setDiffModalOpen(false);
      setTabSelectedEvent(currentTab.id, null);
      clearTabDiffEvents(currentTab.id);
      if (currentRuntime.submittedQuery !== null) {
        const effectiveTimeRange = useAppStore.getState().timeRange;
        void executeTabQuery(
          currentTab.id,
          currentRuntime.submittedQuery,
          nextConnection,
          effectiveTimeRange
        );
      }
    },
    [updateActiveTabConnection, executeTabQuery, setTabSelectedEvent, clearTabDiffEvents],
  );

  // Keep the active tab aligned with a query supplied by navigation, but only
  // when the URL actually changes. Reacting to activeQuery here clobbers a
  // newly switched/created tab with the stale URL value.
  useEffect(() => {
    if (!shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) return;
    lastSyncedUrlQueryRef.current = urlQuery;
    const state = useQueryStore.getState();
    const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
    const currentRuntime = getTabRuntime(state.tabRuntimes, currentTab.id);
    const trimmedUrlQuery = urlQuery.trim();
    const effectiveConnection =
      currentTab.connection ?? useAppStore.getState().activeDatabaseConnection ?? "";
    const effectiveTimeRange =
      parseTimeRangeFromSearchParams(searchParams) ?? useAppStore.getState().timeRange;

    if (currentTab.query !== urlQuery) {
      updateActiveTabQuery(urlQuery);
    }
    if (
      currentRuntime.submittedQuery === trimmedUrlQuery &&
      currentRuntime.submittedConnection === effectiveConnection.trim()
    ) {
      return;
    }
    clearEditorMarkers();
    void executeTabQuery(
      currentTab.id,
      trimmedUrlQuery,
      effectiveConnection,
      effectiveTimeRange
    );
  }, [urlQuery, searchParams, updateActiveTabQuery, executeTabQuery, clearEditorMarkers]);

  // Auto-execute the active tab's initial query once on mount when there is no
  // URL ?q= override and the tab has not yet been executed in this session.
  // Remounting Explore or switching back to an already-executed tab sees
  // submittedQuery !== null and skips re-running so results and history are preserved.
  useEffect(() => {
    if (urlQuery.trim()) return;
    const state = useQueryStore.getState();
    const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
    const currentRuntime = getTabRuntime(state.tabRuntimes, currentTab.id);
    const trimmedQuery = currentTab.query.trim();
    if (!trimmedQuery || currentRuntime.submittedQuery !== null || currentRuntime.isLoading) {
      return;
    }
    const effectiveConnection =
      currentTab.connection ?? useAppStore.getState().activeDatabaseConnection ?? "";
    const effectiveTimeRange =
      parseTimeRangeFromSearchParams(searchParams) ?? useAppStore.getState().timeRange;
    clearEditorMarkers();
    void executeTabQuery(
      currentTab.id,
      trimmedQuery,
      effectiveConnection,
      effectiveTimeRange
    );
    // Intentionally run on mount only — tab switches and edits remain imperative.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Execute query handler (reads live store state so Monaco's Ctrl+Enter closure is never stale,
  // and accepts an optional query override to avoid racing Zustand state reads)
  const handleExecute = useCallback(
    (queryOverride?: string) => {
      const state = useQueryStore.getState();
      const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
      const raw =
        queryOverride !== undefined
          ? queryOverride
          : (editorHandleRef.current?.flushDraft() ?? currentTab.query);
      const currentQuery = raw.trim();
      if (queryOverride !== undefined) {
        updateActiveTabQuery(queryOverride);
        editorHandleRef.current?.setDraft(queryOverride);
      }
      if (!currentQuery) {
        clearEditorMarkers();
        return;
      }
      const effectiveConnection =
        currentTab.connection ?? useAppStore.getState().activeDatabaseConnection ?? "";
      runTabQueryImperative(currentTab.id, currentQuery, effectiveConnection);
    },
    [updateActiveTabQuery, runTabQueryImperative, clearEditorMarkers],
  );
  const handleRetry = useCallback(() => {
    handleExecute(activeRuntime.submittedQuery ?? undefined);
  }, [handleExecute, activeRuntime.submittedQuery]);
  const refetchQuery = handleRetry;
  const fetchNextPage = useCallback(() => {
    return fetchNextTabPage(activeTab.id);
  }, [fetchNextTabPage, activeTab.id]);
  const retryNextPage = fetchNextPage;

  const startRenamingTab = (tab: QueryTab) => {
    setEditingTabId(tab.id);
    setEditingTitle(tab.title);
  };

  const commitRename = () => {
    if (editingTabId) {
      renameTab(editingTabId, editingTitle);
    }
    setEditingTabId(null);
    setEditingTitle("");
  };

  const cancelRename = () => {
    setEditingTabId(null);
    setEditingTitle("");
  };
  // Monaco Editor Mount
  const handleEditorDidMount = useCallback(
    (editor: MonacoType.editor.IStandaloneCodeEditor, monaco: typeof MonacoType) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      setEditorReady(true);
    },
    [],
  );

  const [draftDiffersKey, setDraftDiffersKey] = useState<string | null>(null);
  const handleDraftEdit = useCallback(() => {
    setClearedRequestKey(currentRequestKey);
    clearEditorMarkers();
    const draft = editorHandleRef.current?.getDraft();
    const submitted = activeRuntime.submittedQuery;
    const differs = submitted !== null && draft !== undefined && draft.trim() !== submitted;
    setDraftDiffersKey((prev) => {
      const next = differs ? currentRequestKey : null;
      return prev === next ? prev : next;
    });
  }, [clearEditorMarkers, currentRequestKey, activeRuntime.submittedQuery]);

  const submittedQuery = activeRuntime.submittedQuery ?? "";
  const isFetchingNextPage = activeRuntime.isFetchingNextPage;
  const isFetching = activeRuntime.isLoading || isFetchingNextPage;
  const isLoading = activeRuntime.isLoading && activeRuntime.rows.length === 0;
  const isError = Boolean(activeRuntime.error) && !isAbortError(activeRuntime.error);
  const isNextPageError =
    Boolean(activeRuntime.nextPageError) &&
    activeRuntime.pages.length > 0 &&
    !isAbortError(activeRuntime.nextPageError);
  const queryErrorDisplay = useMemo(
    () => (isError ? resolveQueryError(activeRuntime.error) : null),
    [isError, activeRuntime.error],
  );
  const nextPageErrorDisplay = useMemo(
    () => (isNextPageError ? resolveQueryError(activeRuntime.nextPageError) : null),
    [isNextPageError, activeRuntime.nextPageError],
  );
  const errorMessage = queryErrorDisplay?.messages[0];
  const nextPageErrorMessage = isNextPageError
    ? (nextPageErrorDisplay?.messages[0] ?? "Failed to load next page")
    : undefined;
  const durationMs = isError ? undefined : activeRuntime.durationMs;
  const mergedPagination = useMemo(
    () =>
      mergePaginatedQueryRows(
        isError || activeRuntime.pages.length === 0 ? undefined : activeRuntime.pages,
      ),
    [isError, activeRuntime.pages],
  );
  const pageCount = mergedPagination.pageCount;
  const isOffsetPaginated = mergedPagination.isOffsetPaginated;
  const hasMore = mergedPagination.hasMore;
  const isCompletenessUnknown = mergedPagination.isCompletenessUnknown;
  const isIncomplete = mergedPagination.isIncomplete || isNextPageError;
  const canLoadMore = !isError && Boolean(activeRuntime.nextCursor);
  const limitApplied = activeRuntime.limitApplied;
  const status = getExploreResultStatus({
    enabled: activeRuntime.submittedQuery !== null || activeRuntime.isLoading,
    isLoading,
    isFetching,
    isError,
    hasData: activeRuntime.submittedQuery !== null && !isError && !activeRuntime.isLoading,
  });
  // Sync server LQL diagnostics to Monaco inline markers and clear stale markers
  useEffect(() => {
    if (!editorReady) return;
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;

    const diagnostics = queryErrorDisplay?.diagnostics;
    const modelValue = model.getValue();
    if (
      markersClearedByEdit ||
      isFetching ||
      !isError ||
      !diagnostics ||
      diagnostics.length === 0 ||
      modelValue.trim() !== submittedQuery
    ) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
      return;
    }

    const byteDelta = computeLeadingTrimByteOffset(modelValue, submittedQuery);
    const markers = diagnosticsToMonacoMarkers(
      modelValue,
      diagnostics,
      monaco.MarkerSeverity,
      byteDelta,
    );
    monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, markers);
  }, [
    editorReady,
    markersClearedByEdit,
    isFetching,
    isError,
    queryErrorDisplay,
    submittedQuery,
  ]);

  // Clear markers when switching tabs
  useEffect(() => {
    clearEditorMarkers();
  }, [activeTabId, clearEditorMarkers]);

  const handleJumpToDiagnostic = useCallback((range: LqlMonacoRange) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.setSelection({
      startLineNumber: range.startLineNumber,
      startColumn: range.startColumn,
      endLineNumber: range.endLineNumber,
      endColumn: range.endColumn,
    });
    editor.revealRangeInCenter({
      startLineNumber: range.startLineNumber,
      startColumn: range.startColumn,
      endLineNumber: range.endLineNumber,
      endColumn: range.endColumn,
    });
  }, []);

  const rows = activeRuntime.rows;
  const columns = activeRuntime.columns;
  const collectorSchema = useCollectorSchema(activeConnection || undefined);
  const availableCustomAttributes = useMemo(
    () =>
      mergeCustomAttributes(
        [...(collectorSchema.data?.custom_attributes ?? []), ...(cachedAttributes ?? [])],
        rows,
      ),
    [collectorSchema.data?.custom_attributes, cachedAttributes, rows],
  );
  const getCustomAttributes = useCallback(
    () =>
      useAppStore.getState().queryScopeRevision === queryScopeRevision
        ? availableCustomAttributes
        : [],
    [availableCustomAttributes, queryScopeRevision],
  );
  const exportDisabled = !canExportRows(rows, isError);
  const selectedEvent = activeRuntime.selectedEvent;
  const selectedEventKey = selectedEvent ? getExploreRowKey(selectedEvent) : undefined;
  const diffEvents = activeRuntime.diffEvents;
  const canOpenDiff = diffEvents.length >= 2;
  const isSelectedForDiff = useCallback(
    (event: ExploreRow | null) => (event ? isEventInDiff(diffEvents, event) : false),
    [diffEvents],
  );
  const isDraftDifferent = draftDiffersKey === currentRequestKey;
  const isStale =
    isDraftDifferent || isTabResultStale(activeTab, activeRuntime, activeDatabaseConnection);
  const queryChanged =
    activeRuntime.submittedQuery !== null &&
    (isDraftDifferent || activeQuery.trim() !== activeRuntime.submittedQuery);

  const selectedEventIndex = useMemo(() => {
    if (!selectedEvent) return -1;
    return rows.findIndex((row) => {
      if (row === selectedEvent) return true;
      return getExploreRowKey(row) === selectedEventKey;
    });
  }, [rows, selectedEvent, selectedEventKey]);

  const handleSelectPreviousEvent = useCallback(() => {
    if (selectedEventIndex > 0) {
      setTabSelectedEvent(activeTab.id, rows[selectedEventIndex - 1]);
    }
  }, [activeTab.id, rows, selectedEventIndex, setTabSelectedEvent]);

  const handleSelectNextEvent = useCallback(() => {
    if (selectedEventIndex >= 0 && selectedEventIndex < rows.length - 1) {
      setTabSelectedEvent(activeTab.id, rows[selectedEventIndex + 1]);
    }
  }, [activeTab.id, rows, selectedEventIndex, setTabSelectedEvent]);

  const activeQueryChips = useMemo(() => extractLqlQueryChips(activeQuery), [activeQuery]);
  // Stage-aware filter & group-by injection (FacetSidebar, EventDataGrid, EventDetailDrawer)
  const handleAddFilterFromFacet = useCallback(
    (field: string, operator: "=" | "!=", value: string) => {
      const baseQuery =
        editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery();
      let newQuery: string;
      try {
        newQuery = insertLqlFilter(baseQuery, field, operator, value);
      } catch (error) {
        toast.error(`Cannot add filter: ${error instanceof Error ? error.message : "invalid field"}`);
        return;
      }
      handleExecute(newQuery);
      toast.success(`Filter applied: ${field} ${operator} ${value}`);
    },
    [handleExecute],
  );

  const handleGroupByFromFacet = useCallback(
    (field: string) => {
      const previousQuery =
        editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery();
      let rewritten: { query: string; replacedSummarize: boolean };
      try {
        rewritten = applyLqlGroupByStage(previousQuery, field);
      } catch (error) {
        toast.error(`Cannot group by: ${error instanceof Error ? error.message : "invalid field"}`);
        return;
      }
      handleExecute(rewritten.query);
      if (rewritten.replacedSummarize) {
        toast.success(`Grouped by ${field}`, {
          description: "Replaced existing aggregation stage.",
          action: {
            label: "Undo",
            onClick: () => {
              handleExecute(previousQuery);
            },
          },
        });
      } else {
        toast.success(`Grouped by ${field}`);
      }
    },
    [handleExecute],
  );

  const handleRemoveQueryChip = useCallback(
    (stageIndex: number) => {
      const baseQuery =
        editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery();
      const nextQuery = removeLqlStageAt(baseQuery, stageIndex);
      handleExecute(nextQuery);
    },
    [handleExecute],
  );

  const handleClearAllQueryChips = useCallback(() => {
    const baseQuery =
      editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery();
    const nextQuery = clearLqlFilterAndGroupStages(baseQuery);
    handleExecute(nextQuery);
  }, [handleExecute]);

  const handleExportCsv = useCallback(() => {
    if (exportDisabled) {
      toast.info(isError ? "Cannot export while the query has errors" : "No rows available to export");
      return;
    }
    const header = columns.join(",");
    const csvRows = rows.map((r) =>
      columns.map((c) => JSON.stringify(r[c] ?? "")).join(",")
    );
    const blob = new Blob([[header, ...csvRows].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildExportFilename("csv");
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported results to CSV");
  }, [exportDisabled, isError, rows, columns]);

  const handleExportJson = useCallback(() => {
    if (exportDisabled) {
      toast.info(isError ? "Cannot export while the query has errors" : "No rows available to export");
      return;
    }
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildExportFilename("json");
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported results to JSON");
  }, [exportDisabled, isError, rows]);

  const handleShareQuery = useCallback(() => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    toast.success("Share link copied to clipboard");
  }, []);

  const handleSelectEvent = useCallback(
    (evt: ExploreRow) => {
      setTabSelectedEvent(activeTab.id, evt);
      setDrawerOpen(true);
    },
    [activeTab.id, setTabSelectedEvent],
  );

  const handleViewTrace = useCallback(
    (traceId: string) => {
      navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`);
    },
    [navigate],
  );

  const handleReconstructCortex = useCallback(
    (id: string) => {
      navigate(`/incidents?incident_id=${encodeURIComponent(id)}`);
    },
    [navigate],
  );

  const handleClearDiff = useCallback(() => {
    clearTabDiffEvents(activeTab.id);
    setDiffModalOpen(false);
  }, [activeTab.id, clearTabDiffEvents]);

  const handleToggleDiff = useCallback(
    (event: ExploreRow) => {
      toggleTabDiffEvent(activeTab.id, event);
    },
    [activeTab.id, toggleTabDiffEvent],
  );

  const handleSelectTab = useCallback(
    (tabId: string) => {
      editorHandleRef.current?.flushDraft();
      if (tabId !== activeTab.id) {
        setDrawerOpen(false);
        setDiffModalOpen(false);
      }
      setActiveTabId(tabId);
    },
    [activeTab.id, setActiveTabId],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      editorHandleRef.current?.flushDraft();
      closeTab(tabId);
    },
    [closeTab],
  );

  const handleAddTab = useCallback(() => {
    editorHandleRef.current?.flushDraft();
    setDrawerOpen(false);
    setDiffModalOpen(false);
    addTab(undefined, undefined, activeDatabaseConnection || "");
  }, [addTab, activeDatabaseConnection]);
  // Infer result schema and view availability client-side
  const resultSchema = useMemo(
    () => analyzeQueryResultSchema(columns, rows),
    [columns, rows]
  );

  const viewAvailability = useMemo(
    () => getExploreViewAvailability(resultSchema),
    [resultSchema]
  );

  const [chartConfigState, setChartConfigState] = useState<{
    signature: string;
    config: ExploreChartConfig;
  }>(() => ({
    signature: resultSchema.signature,
    config: getDefaultChartConfig(resultSchema),
  }));

  const chartConfig = useMemo(
    () => reconcileChartConfig(chartConfigState.config, chartConfigState.signature, resultSchema),
    [chartConfigState, resultSchema]
  );

  const handleChartConfigChange = useCallback(
    (next: ExploreChartConfig) => {
      setChartConfigState({ signature: resultSchema.signature, config: next });
    },
    [resultSchema.signature]
  );

  // Fall back to Table whenever a new query result invalidates the active chart tab
  const effectiveView: ExploreViewKey = viewAvailability[activeView].enabled
    ? activeView
    : "table";

  // Build chart data lazily only when the corresponding view is active
  const timeSeriesResult = useMemo(() => {
    if (effectiveView !== "timeseries") {
      return { data: [], series: [], totalSeriesCount: 0, truncatedSeriesCount: 0 };
    }
    return buildExploreTimeSeriesData(rows, {
      xField: chartConfig.timeseries.xField,
      yFields: chartConfig.timeseries.yFields,
      seriesField: chartConfig.timeseries.seriesField || undefined,
    });
  }, [effectiveView, rows, chartConfig.timeseries]);

  const barResult = useMemo(() => {
    if (effectiveView !== "bar") {
      return { data: [], series: [] };
    }
    return buildExploreBarData(rows, {
      xField: chartConfig.bar.xField,
      yFields: chartConfig.bar.yFields,
    });
  }, [effectiveView, rows, chartConfig.bar]);

  const pieResult = useMemo(() => {
    if (effectiveView !== "pie") {
      return { data: [], otherCount: 0 };
    }
    return buildExplorePieData(rows, {
      categoryField: chartConfig.pie.categoryField,
      valueField: chartConfig.pie.valueField,
      topN: chartConfig.pie.topN,
    });
  }, [effectiveView, rows, chartConfig.pie]);

  const exportTooltip = isError
    ? "Export unavailable while query has errors"
    : rows.length === 0
    ? "No rows available to export"
    : undefined;

  const diagnosticsSourceQuery =
    activeQuery.trim() === submittedQuery ? activeQuery : submittedQuery;
  const diagnosticsByteDelta =
    activeQuery.trim() === submittedQuery
      ? computeLeadingTrimByteOffset(activeQuery, submittedQuery)
      : 0;

  return (
    <>
      <h1 className="sr-only">Explore</h1>
      <Tabs
        value={activeTab.id}
        onValueChange={handleSelectTab}
        className="flex flex-col min-h-[calc(100vh-8.75rem)] lg:h-[calc(100vh-8.75rem)] space-y-3 min-w-0"
      >
      {/* Top Header & Tab Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border pb-2 px-1">
        <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1">
          <TabsList className="h-auto bg-transparent border-0 p-0 gap-1.5">
            {orderedTabs.map((t) => {
              const isActive = t.id === activeTab.id;
              const isEditing = editingTabId === t.id;
              return (
                <div
                  key={t.id}
                  role="presentation"
                  className={`flex items-center gap-1 rounded-t-md border border-b-0 transition-colors shrink-0 ${
                    isActive
                      ? "bg-card text-foreground border-border shadow-sm"
                      : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted/70"
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1.5 px-2.5 py-1">
                      {t.isPinned ? (
                        <Pin className="h-3 w-3 text-primary shrink-0" aria-label="Pinned tab" />
                      ) : (
                        <Terminal className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
                      )}
                      <input
                        aria-label="Rename tab"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") {
                            commitRename();
                          } else if (e.key === "Escape") {
                            cancelRename();
                          }
                        }}
                        autoFocus
                        className="w-28 bg-background border border-primary/50 rounded px-1.5 py-0.5 text-xs text-foreground outline-none"
                      />
                    </div>
                  ) : (
                    <TabsTrigger
                      value={t.id}
                      className="gap-1.5 pl-2.5 pr-1.5 py-1.5 text-xs font-medium rounded-none rounded-tl-md border-0 shadow-none bg-transparent hover:bg-transparent text-inherit"
                    >
                      {t.isPinned ? (
                        <Pin className="h-3 w-3 text-primary shrink-0" aria-label="Pinned tab" />
                      ) : (
                        <Terminal className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
                      )}
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          startRenamingTab(t);
                        }}
                        title="Double-click to rename"
                        className="max-w-[140px] truncate select-none"
                      >
                        {t.title}
                      </span>
                    </TabsTrigger>
                  )}

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={`Tab options for ${t.title}`}
                      onClick={(e) => e.stopPropagation()}
                      className="p-0.5 mr-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                    >
                      <MoreHorizontal className="h-3 w-3" aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-36 text-xs">
                      <DropdownMenuItem
                        className="text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRenamingTab(t);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.stopPropagation();
                            startRenamingTab(t);
                          }
                        }}
                      >
                        Rename tab
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          pinTab(t.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.stopPropagation();
                            pinTab(t.id);
                          }
                        }}
                      >
                        {t.isPinned ? "Unpin tab" : "Pin tab"}
                      </DropdownMenuItem>
                      {!t.isPinned && tabs.length > 1 && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-xs text-destructive hover:text-destructive focus-visible:text-destructive"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCloseTab(t.id);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.stopPropagation();
                                handleCloseTab(t.id);
                              }
                            }}
                          >
                            Close tab
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {tabs.length > 1 && !t.isPinned && (
                    <IconButton
                      label={`Close ${t.title}`}
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTab(t.id);
                      }}
                      className="h-auto w-auto text-muted-foreground hover:text-destructive p-0.5 mr-1 rounded"
                    >
                      <X className="h-3 w-3" />
                    </IconButton>
                  )}
                </div>
              );
            })}
          </TabsList>

          <Button
            variant="ghost"
            size="sm"
            onClick={handleAddTab}
            className="h-7 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Tab
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              editorHandleRef.current?.flushDraft();
              setIsVisualMode((prev) => {
                const next = !prev;
                if (next) setEditorReady(false);
                return next;
              });
            }}
            className={`h-7 text-xs gap-1.5 ${isVisualMode ? "bg-primary/20 text-primary border-primary/40" : ""}`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {isVisualMode ? "Monaco Mode" : "Visual Builder"}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              editorHandleRef.current?.flushDraft();
              setSaveDialogOpen(true);
            }}
            className="h-7 text-xs gap-1.5"
          >
            <Bookmark className="h-3.5 w-3.5 text-primary" />
            Save Query
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setSnippetsOpen(true)}
            className="h-7 text-xs gap-1.5"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Snippets
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setHistoryOpen(true)}
            className="h-7 text-xs gap-1.5"
          >
            <History className="h-3.5 w-3.5" />
            History
          </Button>

          {diffEvents.length > 0 && (
            <Button
              variant="default"
              size="sm"
              disabled={!canOpenDiff}
              title={
                canOpenDiff
                  ? "Open side-by-side comparison diff"
                  : "Select 1 more row to compare (2 required)"
              }
              onClick={() => {
                if (canOpenDiff) {
                  setDiffModalOpen(true);
                }
              }}
              className="h-7 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
            >
              <Split className="h-3.5 w-3.5" />
              Compare ({diffEvents.length}/2)
            </Button>
          )}

          <div className="h-5 w-px bg-border mx-0.5" aria-hidden="true" />

          <TimeRangePicker value={timeRange} onChange={handleTimeRangeChange} />

          <AutoRefreshControl
            onRefresh={() => {
              handleExecute();
            }}
            isRefreshing={isFetching}
          />
        </div>
      </div>

      {/* Query Input Section (Monaco or Visual Builder) */}
      <TabsContent
        value={activeTab.id}
        className="mt-0 flex-1 flex flex-col space-y-3 overflow-hidden"
      >
      {isVisualMode ? (
        <VisualQueryBuilder
          initialQuery={activeQuery}
          availableCustomAttributes={availableCustomAttributes}
          onApply={(lql) => {
            setIsVisualMode(false);
            handleExecute(lql);
          }}
          onCancel={() => setIsVisualMode(false)}
        />
      ) : (
        <ExploreQueryEditor
          ref={editorHandleRef}
          tabId={activeTab.id}
          storeQuery={activeQuery}
          activeDatabaseConnection={activeConnection}
          databaseConnections={databaseConnections}
          onDatabaseConnectionChange={handleConnectionChange}
          onPersistDraft={updateActiveTabQuery}
          onExecute={handleExecute}
          onCancel={handleCancel}
          onEditorMount={handleEditorDidMount}
          onDraftEdit={handleDraftEdit}
          getCustomAttributes={getCustomAttributes}
          isLoading={isLoading}
          isFetching={isFetching}
          status={status}
          durationMs={durationMs}
          rowCount={rows.length}
          isTruncated={hasMore}
          isCompletenessUnknown={isCompletenessUnknown}
          isIncomplete={isIncomplete}
        />
      )}

      {/* Inline Stale-Result Notice */}
      {isStale && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-200 text-xs flex-shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            <span className="truncate">
              {queryChanged
                ? "Query edited since last run."
                : "Connection changed since last run."}{" "}
              {activeRuntime.error
                ? `Showing error from previous run${
                    activeRuntime.durationMs !== undefined ? ` (${activeRuntime.durationMs}ms)` : ""
                  }.`
                : `Showing results from previous run (${
                    activeRuntime.durationMs !== undefined ? `${activeRuntime.durationMs}ms, ` : ""
                  }${rows.length} rows).`}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleExecute()}
            className="h-6 px-2.5 text-xs bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-800 dark:text-amber-200 shrink-0"
          >
            Re-run
          </Button>
        </div>
      )}

      {/* Diagnostics / Error Panel (LQL diagnostics and generic/network failures) */}
      {queryErrorDisplay && (
        <DiagnosticsPanel
          errorDisplay={queryErrorDisplay}
          sourceQuery={diagnosticsSourceQuery}
          byteOffsetDelta={diagnosticsByteDelta}
          onJumpToRange={isVisualMode ? undefined : handleJumpToDiagnostic}
        />
      )}

      {/* Truncation & Offset-Pagination Incompleteness Notice Bar */}
      {isIncomplete && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-status-warning-surface border border-status-warning-border text-status-warning text-xs flex-shrink-0"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {hasMore ? (
                isOffsetPaginated ? (
                  <>
                    Showing first {rows.length.toLocaleString()} rows across {pageCount} offset-based pages. More
                    matching events exist on the server, and events arriving between pages may be missing, shifted, or
                    duplicated.
                  </>
                ) : (
                  <>Showing first {rows.length.toLocaleString()} rows. More matching events exist on the server.</>
                )
              ) : isCompletenessUnknown ? (
                isOffsetPaginated ? (
                  <>
                    Loaded {rows.length.toLocaleString()} rows across {pageCount} offset-based pages. Collector did not
                    return truncation metadata — results may be capped at the server limit, and events arriving between
                    pages may be missing, shifted, or duplicated.
                  </>
                ) : (
                  <>
                    Showing {rows.length.toLocaleString()} rows. Collector did not return truncation metadata — results
                    may be capped at the server limit and cannot be confirmed complete.
                  </>
                )
              ) : (
                <>
                  Loaded {rows.length.toLocaleString()} rows across {pageCount} offset-based pages. Offset
                  pagination is not snapshot-isolated — events arriving between pages may be missing, shifted, or
                  duplicated.
                </>
              )}
              {isNextPageError && (
                <span className="ml-1.5 font-medium text-status-error">
                  Failed to load next page{nextPageErrorMessage ? `: ${nextPageErrorMessage}` : "."}
                </span>
              )}
            </span>
          </div>
          {hasMore && canLoadMore ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void (isNextPageError ? retryNextPage() : fetchNextPage())}
              disabled={isFetchingNextPage}
              className="h-7 text-xs border-status-warning-border bg-transparent text-status-warning hover:bg-status-warning-surface shrink-0"
            >
              {isFetchingNextPage
                ? "Loading..."
                : isNextPageError
                  ? `Retry next ${limitApplied.toLocaleString()}`
                  : `Load next ${limitApplied.toLocaleString()}`}
            </Button>
          ) : !hasMore && isOffsetPaginated ? (
            <Button
              variant="outline"
              size="sm"
              onClick={refetchQuery}
              disabled={isFetching}
              className="h-7 text-xs border-status-warning-border bg-transparent text-status-warning hover:bg-status-warning-surface shrink-0"
            >
              {isFetching ? "Refreshing..." : "Refresh"}
            </Button>
          ) : null}
        </div>
      )}

      {/* Results Workspace: Facet Sidebar + Visualizations + Docked Inspector */}
      <div className="flex-1 flex gap-3 min-h-0 overflow-hidden min-w-0">
        {/* Desktop Facet Discovery Sidebar */}
        <div className="hidden lg:flex shrink-0 h-full">
          <FacetSidebar
            events={rows}
            onAddFilter={handleAddFilterFromFacet}
            onGroupBy={handleGroupByFromFacet}
            isLoading={isLoading}
            isError={isError}
            errorMessage={errorMessage}
            onRetry={handleRetry}
            pinnedFacets={pinnedFacets}
            onTogglePinFacet={togglePinFacet}
          />
        </div>

        {/* Center Results Container */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-card border border-border rounded-lg shadow-sm">
          {/* Active Filters & Grouping Chip Strip */}
          {activeQueryChips.length > 0 && (
            <div
              data-testid="active-query-chips"
              className="px-3 py-1.5 bg-muted/30 border-b border-border flex items-center justify-between gap-2 flex-shrink-0"
            >
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="text-[11px] font-medium text-muted-foreground shrink-0">
                  Active Filters:
                </span>
                {activeQueryChips.map((chip) => (
                  <button
                    key={`${chip.stageIndex}-${chip.rawStage}`}
                    type="button"
                    title={`Remove ${chip.rawStage}`}
                    aria-label={`Remove ${chip.label}`}
                    onClick={() => handleRemoveQueryChip(chip.stageIndex)}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                      chip.kind === "group"
                        ? "bg-status-warning-surface border-status-warning-border text-status-warning hover:opacity-90"
                        : "bg-status-accent-surface border-status-accent-border text-status-accent hover:opacity-90"
                    }`}
                  >
                    <span className="truncate max-w-[260px]">{chip.label}</span>
                    <X className="h-3 w-3 opacity-70 hover:opacity-100 shrink-0" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleClearAllQueryChips}
                className="text-[11px] text-muted-foreground hover:text-foreground transition-colors shrink-0"
              >
                Clear all
              </button>
            </div>
          )}
          {/* Result Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2 border-b border-border bg-card/60 flex-shrink-0">
            {/* Mobile Facets trigger + View switcher */}
            <div className="flex items-center gap-2 min-w-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setFacetsOpen(true)}
                className="lg:hidden h-7 text-xs gap-1.5 shrink-0"
              >
                <Filter className="h-3.5 w-3.5 text-primary" />
                Facets
              </Button>

              <div
                role="group"
                aria-label="Result view"
                className="flex items-center flex-wrap gap-1 bg-muted p-0.5 rounded-md max-w-full"
              >
                {[
                  { key: "table" as const, label: "Table", icon: TableIcon },
                  { key: "timeseries" as const, label: "Time Series", icon: LineChart },
                  { key: "bar" as const, label: "Bar", icon: BarChart2 },
                  { key: "pie" as const, label: "Pie", icon: PieIcon },
                  { key: "json" as const, label: "JSON", icon: FileJson },
                ].map(({ key, label, icon: Icon }) => {
                  const availability = viewAvailability[key];
                  const isDisabled = !availability.enabled;
                  const isSelected = effectiveView === key;

                  return (
                    <div
                      key={key}
                      className="relative group shrink-0"
                      title={isDisabled ? availability.reason : undefined}
                    >
                      <ToggleButton
                        pressed={isSelected}
                        variant="ghost"
                        size="sm"
                        disabled={isDisabled}
                        aria-disabled={isDisabled}
                        onClick={() => {
                          if (!isDisabled) updateActiveTabView(key);
                        }}
                        className={`h-auto flex items-center gap-1.5 px-2.5 py-1 text-xs rounded font-medium transition-colors whitespace-nowrap ${
                          isDisabled
                            ? "text-muted-foreground opacity-40 cursor-not-allowed"
                            : isSelected
                              ? "bg-primary/15 text-primary border border-primary/30 shadow-xs hover:bg-primary/15"
                              : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Icon className="h-3 w-3" aria-hidden="true" />
                        <span>{label}</span>
                      </ToggleButton>
                      {isDisabled && availability.reason && (
                        <div
                          role="tooltip"
                          className="pointer-events-none hidden group-hover:block group-focus-within:block absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-30 whitespace-nowrap px-2.5 py-1 rounded bg-popover border border-border text-[11px] text-popover-foreground shadow-lg"
                        >
                          {availability.reason}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Export & Actions */}
            <div className="flex items-center justify-end gap-1.5 flex-wrap shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                disabled={exportDisabled}
                title={exportTooltip ?? "Export results as CSV"}
                className="h-7 text-xs gap-1"
              >
                <Download className="h-3 w-3" />
                CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportJson}
                disabled={exportDisabled}
                title={exportTooltip ?? "Export results as JSON"}
                className="h-7 text-xs gap-1"
              >
                <Download className="h-3 w-3" />
                JSON
              </Button>
              <Button variant="outline" size="sm" onClick={handleShareQuery} className="h-7 text-xs gap-1">
                <Share2 className="h-3 w-3" />
                Share
              </Button>
            </div>
          </div>

          {/* Inline Chart Column Selector Toolbar */}
          {(effectiveView === "timeseries" || effectiveView === "bar" || effectiveView === "pie") && (
            <ExploreChartToolbar
              activeView={effectiveView}
              schema={resultSchema}
              config={chartConfig}
              onChange={handleChartConfigChange}
              totalSeriesCount={timeSeriesResult.totalSeriesCount}
              truncatedSeriesCount={timeSeriesResult.truncatedSeriesCount}
              pieOtherCount={pieResult.otherCount}
            />
          )}

          {/* View Content Area */}
          <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
            {isFetching && (
              <div
                role="progressbar"
                aria-label="Running LQL query"
                className="absolute top-0 left-0 right-0 h-[2px] bg-primary/20 z-30 overflow-hidden"
              >
                <div className="h-full w-1/2 bg-gradient-to-r from-purple-600 via-fuchsia-400 to-purple-500 animate-progress-indeterminate" />
              </div>
            )}

            {isFetching && rows.length === 0 ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="results-loading-empty"
                className="h-full flex items-center justify-center p-6"
              >
                <div className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-card/95 border border-primary/25 shadow-lg">
                  <RefreshCw className="h-4 w-4 text-primary animate-spin" />
                  <span className="text-xs font-medium text-foreground tracking-wide">
                    Running LQL query...
                  </span>
                </div>
              </div>
            ) : (
              <>
                <div
                  className={`h-full ${effectiveView === "table" || effectiveView === "json" ? "overflow-hidden" : "overflow-auto"} p-2 min-w-0 transition-opacity duration-200 ${
                    isFetching ? "opacity-45 select-none" : ""
                  }`}
                >
                  {effectiveView === "table" && (
                    <EventDataGrid
                      events={rows}
                      columns={columns}
                      onSelectEvent={handleSelectEvent}
                      onViewTrace={handleViewTrace}
                      onFilterByValue={handleAddFilterFromFacet}
                      onGroupBy={handleGroupByFromFacet}
                      selectedEventId={selectedEvent ? String(selectedEvent.event_id || "") : undefined}
                      selectedEventKey={selectedEventKey}
                      selectedForDiff={diffEvents}
                      onToggleDiffSelect={handleToggleDiff}
                      onClearDiff={handleClearDiff}
                      isLoading={isLoading}
                      isError={isError}
                      errorMessage={errorMessage}
                      onRetry={handleRetry}
                    />
                  )}

                  {effectiveView === "timeseries" && (
                    <div className="h-full min-h-[340px] p-3 flex flex-col">
                      <div className="flex-1 min-h-[320px]">
                        <Suspense fallback={<ChartLoadingFallback />}>
                          <TimeSeriesChart
                            data={timeSeriesResult.data}
                            xField={chartConfig.timeseries.xField}
                            series={timeSeriesResult.series}
                            showLegend={timeSeriesResult.series.length > 0}
                            height={340}
                            title="Time Series Chart"
                            titleAs="h2"
                            enableTableToggle
                          />
                        </Suspense>
                      </div>
                    </div>
                  )}

                  {effectiveView === "bar" && (
                    <div className="h-full min-h-[340px] p-3 flex flex-col">
                      <div className="flex-1 min-h-[320px]">
                        <Suspense fallback={<ChartLoadingFallback />}>
                          <BarChart
                            data={barResult.data}
                            xField={chartConfig.bar.xField}
                            series={barResult.series}
                            showLegend={barResult.series.length > 1}
                            height={340}
                            title="Bar Aggregation Chart"
                            titleAs="h2"
                            enableTableToggle
                          />
                        </Suspense>
                      </div>
                    </div>
                  )}

                  {effectiveView === "pie" && (
                    <div className="h-full min-h-[340px] p-3 flex flex-col">
                      <div className="flex-1 min-h-[320px]">
                        <Suspense fallback={<ChartLoadingFallback />}>
                          <PieChart
                            data={pieResult.data}
                            height={340}
                            title="Distribution Pie Chart"
                            titleAs="h2"
                            enableTableToggle
                          />
                        </Suspense>
                      </div>
                    </div>
                  )}

                  {effectiveView === "json" && <VirtualizedJsonView rows={rows} />}
                </div>

                {isFetching && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="results-loading-overlay"
                    className="absolute inset-0 z-20 flex items-center justify-center bg-background/35 backdrop-blur-[1px] pointer-events-none"
                  >
                    <div className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-card/95 border border-primary/25 shadow-xl">
                      <RefreshCw className="h-4 w-4 text-primary animate-spin" />
                      <span className="text-xs font-medium text-foreground tracking-wide">
                        Running LQL query...
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Sticky Pagination Footer Bar */}
          {rows.length > 0 && hasMore && (
            <div className="flex items-center justify-between px-4 py-2 border-t border-border bg-card/80 flex-shrink-0">
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {isNextPageError ? (
                  <span role="alert" className="text-status-error">
                    Loaded {rows.length.toLocaleString()} rows · Failed to load next page
                    {nextPageErrorMessage ? `: ${nextPageErrorMessage}` : ""}
                  </span>
                ) : (
                  <>
                    Loaded {rows.length.toLocaleString()} rows · {canLoadMore ? "Cursor ready" : "More rows on server"}
                  </>
                )}
              </span>
              {canLoadMore && (
                <Button
                  size="sm"
                  onClick={() => void (isNextPageError ? retryNextPage() : fetchNextPage())}
                  disabled={isFetchingNextPage}
                  className="h-7 text-xs bg-primary text-primary-foreground font-medium"
                >
                  {isFetchingNextPage
                    ? "Loading..."
                    : isNextPageError
                      ? "Retry next page"
                      : "Load more"}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Docked Event Inspector (Desktop >= 1024px) */}
        {isDesktopViewport && (
          <EventDetailDrawer
            event={selectedEvent}
            open={drawerOpen && Boolean(selectedEvent)}
            onOpenChange={setDrawerOpen}
            mode="docked"
            currentIndex={selectedEventIndex >= 0 ? selectedEventIndex : undefined}
            totalCount={rows.length}
            onPrevious={handleSelectPreviousEvent}
            onNext={handleSelectNextEvent}
            onFilterByField={handleAddFilterFromFacet}
            onGroupBy={handleGroupByFromFacet}
            onViewTrace={handleViewTrace}
            onReconstructCortex={handleReconstructCortex}
            onAddToDiff={handleToggleDiff}
            isSelectedForDiff={isSelectedForDiff(selectedEvent)}
          />
        )}
      </div>

      {/* Mobile Facet Sidebar Drawer */}
      <Sheet open={facetsOpen} onOpenChange={setFacetsOpen}>
        <SheetContent side="left" className="w-[85vw] max-w-xs p-0 pt-10 flex flex-col">
          <FacetSidebar
            events={rows}
            onAddFilter={(field, op, value) => {
              handleAddFilterFromFacet(field, op, value);
              setFacetsOpen(false);
            }}
            onGroupBy={(field) => {
              handleGroupByFromFacet(field);
              setFacetsOpen(false);
            }}
            isLoading={isLoading}
            isError={isError}
            errorMessage={errorMessage}
            onRetry={handleRetry}
            pinnedFacets={pinnedFacets}
            onTogglePinFacet={togglePinFacet}
            className="w-full border-r-0 bg-transparent"
          />
        </SheetContent>
      </Sheet>

      {/* Drawers and Modals */}
      </TabsContent>
      <QuerySnippetsDrawer
        open={snippetsOpen}
        onOpenChange={setSnippetsOpen}
        onSelectSnippet={handleExecute}
      />

      <QueryHistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onSelectQuery={(q, connection) => {
          const targetConnection = connection ?? "";
          updateActiveTabQuery(q);
          updateActiveTabConnection(targetConnection);
          editorHandleRef.current?.setDraft(q);
          runTabQueryImperative(activeTab.id, q, targetConnection);
        }}
      />

      {!isDesktopViewport && (
        <EventDetailDrawer
          event={selectedEvent}
          open={drawerOpen && Boolean(selectedEvent)}
          onOpenChange={setDrawerOpen}
          mode="sheet"
          currentIndex={selectedEventIndex >= 0 ? selectedEventIndex : undefined}
          totalCount={rows.length}
          onPrevious={handleSelectPreviousEvent}
          onNext={handleSelectNextEvent}
          onFilterByField={handleAddFilterFromFacet}
          onGroupBy={handleGroupByFromFacet}
          onViewTrace={handleViewTrace}
          onReconstructCortex={handleReconstructCortex}
          onAddToDiff={handleToggleDiff}
          isSelectedForDiff={isSelectedForDiff(selectedEvent)}
        />
      )}

      <EventDiffModal
        events={diffEvents}
        open={diffModalOpen && diffEvents.length >= 2}
        onOpenChange={setDiffModalOpen}
        onClearDiff={handleClearDiff}
      />
      <SaveQueryDialog
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        initialQuery={activeQuery}
      />
      </Tabs>
    </>
  );
}
