import { lazy, Suspense, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections, checkLqlQuery, type LqlDiagnostic } from "@/lib/api/events";
import { useExploreController } from "@/lib/use-explore-controller";
import { getExploreRowKey, type ExploreRow } from "@/lib/explore-state";
import { ApiError, isAbortError } from "@/lib/api/errors";
import { isLatestRequest, type QueryErrorDisplay } from "@/lib/page-logic";
import { useCollectorSchema } from "@/lib/hooks";
import {
  useQueryStore,
  orderTabs,
  isTabResultStale,
  normalizeConnectionScopeKey,
  type QueryTab,
} from "@/stores/query.store";
import type { ExploreViewMode } from "@/stores/saved-queries.store";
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
  type LiveCheckStatus,
} from "@/components/lql/ExploreQueryEditor";
import { DiagnosticsPanel } from "@/components/lql/DiagnosticsPanel";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import {
  parseTimeRangeFromSearchParams,
  resolveAutoRefreshInterval,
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
  Bookmark,
  Filter,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";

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

const EMPTY_TIMESERIES_RESULT = {
  data: [] as Record<string, unknown>[],
  series: [] as { key: string; label: string; color: string }[],
  totalSeriesCount: 0,
  truncatedSeriesCount: 0,
};
const EMPTY_BAR_RESULT = {
  data: [] as Record<string, unknown>[],
  series: [] as { key: string; label: string; color: string }[],
};
const EMPTY_PIE_RESULT = {
  data: [] as { name: string; value: number }[],
  otherCount: 0,
};
const EMPTY_DIAGNOSTICS: LqlDiagnostic[] = [];
const EMPTY_ROWS: Record<string, unknown>[] = [];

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
  const location = useLocation();
  const activeDatabaseConnection = useAppStore((s) => s.activeDatabaseConnection);
  const queryScopeRevision = useAppStore((s) => s.queryScopeRevision);
  const collectorUrl = useAppStore((s) => s.collectorUrl);
  const apiKey = useAppStore((s) => s.apiKey);
  const activeCollector = useAppStore((s) => s.activeCollector);
  const activeEnvironment = useAppStore((s) => s.activeEnvironment);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const autoRefreshInterval = useAppStore((s) => s.autoRefreshInterval);

  const tabs = useQueryStore((s) => s.tabs);
  const activeTabId = useQueryStore((s) => s.activeTabId);
  const tabExecution = useQueryStore((s) => s.tabExecution);
  const tabVisualState = useQueryStore((s) => s.tabVisualState);
  const pinnedFacets = useQueryStore((s) => s.pinnedFacets);
  const addTab = useQueryStore((s) => s.addTab);
  const closeTab = useQueryStore((s) => s.closeTab);
  const setActiveTabId = useQueryStore((s) => s.setActiveTabId);
  const updateActiveTabQuery = useQueryStore((s) => s.updateActiveTabQuery);
  const updateActiveTabConnection = useQueryStore((s) => s.updateActiveTabConnection);
  const setTabActiveView = useQueryStore((s) => s.setTabActiveView);
  const setTabVisualMode = useQueryStore((s) => s.setTabVisualMode);
  const setTabVisualState = useQueryStore((s) => s.setTabVisualState);
  const renameTab = useQueryStore((s) => s.renameTab);
  const pinTab = useQueryStore((s) => s.pinTab);
  const togglePinFacet = useQueryStore((s) => s.togglePinFacet);
  const orderedTabs = useMemo(() => orderTabs(tabs), [tabs]);
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const activeView: ExploreViewMode = activeTab?.activeView ?? "table";
  const isVisualMode = Boolean(activeTab?.isVisualMode);
  const activeConnection = activeTab?.connection ?? activeDatabaseConnection ?? "";
  const effectiveConnectionKey = normalizeConnectionScopeKey(activeConnection);
  const cachedAttributes = useQueryStore((s) =>
    s.cachedAttributesRevision === queryScopeRevision
      ? s.cachedAttributesByConnection[effectiveConnectionKey]
      : undefined
  );

  // Inline tab rename state
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  // Drawers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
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
  const [markersClearedFor, setMarkersClearedFor] = useState<string | null>(null);
  const [draftSnapshot, setDraftSnapshot] = useState<{ tabId: string; query: string } | null>(null);

  // Live dry-run validation state
  const [liveCheckState, setLiveCheckState] = useState<{
    tabId: string;
    connection: string;
    scopeRevision: number;
    query: string;
    status: LiveCheckStatus;
    diagnostics: LqlDiagnostic[];
  }>({
    tabId: "",
    connection: "",
    scopeRevision: -1,
    query: "",
    status: "idle",
    diagnostics: [],
  });
  const liveCheckStateRef = useRef(liveCheckState);
  useEffect(() => {
    liveCheckStateRef.current = liveCheckState;
  }, [liveCheckState]);
  const liveCheckRequestIdRef = useRef(0);
  const liveCheckAbortRef = useRef<AbortController | null>(null);
  const liveCheckTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | undefined>(undefined);
  const lastScheduledCheckKeyRef = useRef<string>("");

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
  }, [queryScopeRevision, collectorUrl, apiKey, activeCollector, activeEnvironment]);

  // Synchronize global time range with URL search params without remounting Monaco.
  // Reads live store state via getState() so React StrictMode double-effects remain idempotent.
  const initialTimeRange = useMemo(
    () => parseTimeRangeFromSearchParams(searchParams) ?? useAppStore.getState().timeRange,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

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


  const clearEditorMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    const model = typeof editor?.getModel === "function" ? editor.getModel() : null;
    if (monaco && model && typeof monaco.editor?.setModelMarkers === "function") {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  const syncUrlQuery = useCallback(
    (query: string) => {
      const effectiveRange = useAppStore.getState().timeRange;
      setSearchParams((prev) => {
        const next = writeTimeRangeToSearchParams(prev, effectiveRange);
        next.set("q", query);
        return next;
      });
    },
    [setSearchParams],
  );

  const getDraftQuery = useCallback(
    () => editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery(),
    [],
  );

  const navState = location.state as { runTabId?: string } | null;

  const controller = useExploreController({
    urlQuery,
    activeDatabaseConnection: activeConnection,
    timeRange,
    initialTimeRange,
    runTabId: navState?.runTabId,
    getDraftQuery,
    onSyncUrlQuery: syncUrlQuery,
    onScopeReset: clearEditorMarkers,
  });

  const {
    resolvedTabId,
    activeQuery,
    submittedQuery,
    executionRevision,
    status,
    isFetching,
    isLoading,
    isError,
    isNextPageError,
    queryErrorDisplay,
    errorMessage,
    nextPageErrorMessage,
    durationMs,
    rows,
    columns,
    pageCount,
    isOffsetPaginated,
    hasMore,
    isCompletenessUnknown,
    isIncomplete,
    canLoadMore,
    limitApplied,
    isFetchingNextPage,
    fetchNextPage,
    retryNextPage,
    exportDisabled,
    selectedEvent,
    selectedEventKey,
    drawerOpen,
    diffEvents,
    diffModalOpen,
    canOpenDiff,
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
  } = controller;

  const currentTabExecution = tabExecution[resolvedTabId];
  const executionKey = `${resolvedTabId}:${executionRevision}`;
  const markersClearedByEdit = markersClearedFor === executionKey;

  const handleConnectionChange = useCallback(
    (nextConnection: string) => {
      updateActiveTabConnection(nextConnection);
      const state = useQueryStore.getState();
      const currentTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
      const currentExec = state.getTabExecution(currentTab.id);
      if (currentExec.submittedQuery.trim()) {
        executeQuery(currentExec.submittedQuery, undefined, nextConnection);
      }
    },
    [updateActiveTabConnection, executeQuery],
  );

  // Execute query handler — always forces a fresh /lql/query request for the active tab
  const handleExecute = useCallback(
    (explicitQuery?: string) => {
      const raw =
        explicitQuery !== undefined
          ? explicitQuery
          : (editorHandleRef.current?.flushDraft() ?? useQueryStore.getState().getActiveQuery());
      if (explicitQuery !== undefined) {
        updateActiveTabQuery(explicitQuery);
        editorHandleRef.current?.setDraft(explicitQuery);
      }
      setDraftSnapshot(null);
      setMarkersClearedFor(null);
      const latestLiveCheck = liveCheckStateRef.current;
      const hasMatchingLiveDiagnostics =
        latestLiveCheck.tabId === resolvedTabId &&
        latestLiveCheck.connection === activeConnection &&
        latestLiveCheck.scopeRevision === queryScopeRevision &&
        latestLiveCheck.query === raw &&
        latestLiveCheck.diagnostics.length > 0;
      if (!hasMatchingLiveDiagnostics) {
        clearEditorMarkers();
      }
      executeQuery(raw);
    },
    [
      updateActiveTabQuery,
      clearEditorMarkers,
      executeQuery,
      resolvedTabId,
      activeConnection,
      queryScopeRevision,
    ],
  );

  // Debounced live dry-run validation via POST /lql/check
  const scheduleLiveCheck = useCallback(
    (query: string, tabId: string, connection: string, scopeRevision: number) => {
      const checkKey = `${scopeRevision}\0${tabId}\0${connection}\0${query}`;
      if (checkKey === lastScheduledCheckKeyRef.current) {
        return;
      }
      lastScheduledCheckKeyRef.current = checkKey;

      if (liveCheckTimerRef.current !== undefined) {
        globalThis.clearTimeout(liveCheckTimerRef.current);
        liveCheckTimerRef.current = undefined;
      }
      liveCheckAbortRef.current?.abort();
      liveCheckAbortRef.current = null;
      const requestId = ++liveCheckRequestIdRef.current;

      const hasQuery = Boolean(query.trim());
      setLiveCheckState({
        tabId,
        connection,
        scopeRevision,
        query,
        status: hasQuery ? "checking" : "idle",
        diagnostics: [],
      });
      if (!hasQuery) return;

      liveCheckTimerRef.current = globalThis.setTimeout(() => {
        liveCheckTimerRef.current = undefined;
        const controller = new AbortController();
        const isCurrentCheck = () => {
          if (
            !isLatestRequest(requestId, liveCheckRequestIdRef.current) ||
            controller.signal.aborted
          ) {
            return false;
          }
          const appState = useAppStore.getState();
          if (appState.queryScopeRevision !== scopeRevision) {
            return false;
          }
          const queryState = useQueryStore.getState();
          const currentTab =
            queryState.tabs.find((t) => t.id === queryState.activeTabId) ?? queryState.tabs[0];
          const currentTabId = currentTab?.id ?? "";
          const currentConnection =
            currentTab?.connection ?? appState.activeDatabaseConnection ?? "";
          return currentTabId === tabId && currentConnection === connection;
        };
        if (!isCurrentCheck()) return;
        liveCheckAbortRef.current = controller;

        void checkLqlQuery(query, {
          connection: connection || undefined,
          signal: controller.signal,
        })
          .then((result) => {
            if (!isCurrentCheck()) return;
            setLiveCheckState({
              tabId,
              connection,
              scopeRevision,
              query,
              diagnostics: result.diagnostics,
              status: result.ok && result.diagnostics.length === 0 ? "valid" : "error",
            });
          })
          .catch((error: unknown) => {
            if (!isCurrentCheck()) return;
            if (isAbortError(error)) {
              return;
            }
            if (
              error instanceof ApiError &&
              error.status === 503 &&
              error.body.includes("lql_compiler_busy")
            ) {
              // Keep diagnostics only when they already belong to this exact tab, connection, and query.
              setLiveCheckState((prev) => {
                const matchesExactTarget =
                  prev.tabId === tabId &&
                  prev.connection === connection &&
                  prev.scopeRevision === scopeRevision &&
                  prev.query === query;
                return {
                  tabId,
                  connection,
                  scopeRevision,
                  query,
                  diagnostics: matchesExactTarget ? prev.diagnostics : [],
                  status: "busy",
                };
              });
              return;
            }
            // Old Go collectors return the default mux 404 for the missing route.
            // Do not treat a structured 404 or an authorization error as an old collector.
            let status: LiveCheckStatus = "failed";
            if (error instanceof ApiError) {
              if (error.status === 404 && error.body.trim() === "404 page not found") {
                status = "unavailable";
              } else if (error.status === 401 || error.status === 403) {
                status = "denied";
              }
            }
            // Execution remains explicit; a failed dry run never creates query diagnostics.
            setLiveCheckState({
              tabId,
              connection,
              scopeRevision,
              query,
              diagnostics: [],
              status,
            });
          });
      }, 300);
    },
    [],
  );

  useEffect(() => {
    const query = editorHandleRef.current?.getDraft() ?? activeQuery;
    scheduleLiveCheck(query, resolvedTabId, activeConnection, queryScopeRevision);
  }, [activeQuery, resolvedTabId, activeConnection, queryScopeRevision, scheduleLiveCheck]);

  useEffect(() => {
    return () => {
      // React development Strict Mode replays effects on the same refs.
      lastScheduledCheckKeyRef.current = "";
      if (liveCheckTimerRef.current !== undefined) {
        globalThis.clearTimeout(liveCheckTimerRef.current);
        liveCheckTimerRef.current = undefined;
      }
      liveCheckAbortRef.current?.abort();
      liveCheckAbortRef.current = null;
    };
  }, []);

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

  const autoRefreshQueryRef = useRef(autoRefreshQuery);
  useEffect(() => {
    autoRefreshQueryRef.current = autoRefreshQuery;
  }, [autoRefreshQuery]);

  // Auto-refresh polling for the active tab's last submitted query when a relative time range is active
  const refreshIntervalMs = resolveAutoRefreshInterval(autoRefreshInterval, timeRange);
  useEffect(() => {
    if (refreshIntervalMs === false) return;
    const timer = window.setInterval(() => {
      autoRefreshQueryRef.current();
    }, refreshIntervalMs);
    return () => window.clearInterval(timer);
  }, [refreshIntervalMs]);

  // Global Ctrl+S / Cmd+S shortcut to open Save Query dialog
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        editorHandleRef.current?.flushDraft();
        setSaveDialogOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const collectorSchema = useCollectorSchema(activeConnection || undefined);
  const rowsForCustomAttributes = useMemo(() => {
    if (!currentTabExecution || rows.length === 0) return EMPTY_ROWS;
    const dataConnectionKey = normalizeConnectionScopeKey(
      currentTabExecution.dataConnection ?? currentTabExecution.connection,
    );
    return dataConnectionKey === effectiveConnectionKey ? rows : EMPTY_ROWS;
  }, [currentTabExecution, effectiveConnectionKey, rows]);
  const availableCustomAttributes = useMemo(
    () =>
      mergeCustomAttributes(
        [...(collectorSchema.data?.custom_attributes ?? []), ...(cachedAttributes ?? [])],
        rowsForCustomAttributes,
      ),
    [collectorSchema.data?.custom_attributes, cachedAttributes, rowsForCustomAttributes],
  );
  const getCustomAttributes = useCallback(() => {
    const appState = useAppStore.getState();
    if (appState.queryScopeRevision !== queryScopeRevision) {
      return [];
    }
    const queryState = useQueryStore.getState();
    const currentTab =
      queryState.tabs.find((t) => t.id === queryState.activeTabId) ?? queryState.tabs[0];
    const liveConnectionKey = normalizeConnectionScopeKey(
      currentTab?.connection ?? appState.activeDatabaseConnection,
    );
    return liveConnectionKey === effectiveConnectionKey ? availableCustomAttributes : [];
  }, [availableCustomAttributes, effectiveConnectionKey, queryScopeRevision]);

  // Monaco Editor Mount
  const handleEditorDidMount = useCallback(
    (editor: MonacoType.editor.IStandaloneCodeEditor, monaco: typeof MonacoType) => {
      editorRef.current = editor;
      monacoRef.current = monaco;

      // Keyboard shortcut: Ctrl+S or Cmd+S to save query
      if (typeof editor?.addCommand === "function" && monaco?.KeyMod && monaco?.KeyCode) {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
          editorHandleRef.current?.flushDraft();
          setSaveDialogOpen(true);
        });
      }
    },
    [],
  );

  const handleDraftEdit = useCallback(
    (draft: string) => {
      setMarkersClearedFor(executionKey);
      clearEditorMarkers();
      setDraftSnapshot((prev) =>
        prev && prev.tabId === resolvedTabId && prev.query === draft
          ? prev
          : { tabId: resolvedTabId, query: draft },
      );
      scheduleLiveCheck(draft, resolvedTabId, activeConnection, queryScopeRevision);
    },
    [
      executionKey,
      clearEditorMarkers,
      resolvedTabId,
      scheduleLiveCheck,
      activeConnection,
      queryScopeRevision,
    ],
  );

  const liveDraftQuery =
    draftSnapshot?.tabId === resolvedTabId ? draftSnapshot.query : undefined;
  const isStale =
    !isFetching &&
    isTabResultStale(activeTab, currentTabExecution, activeDatabaseConnection, liveDraftQuery);
  const queryChanged =
    Boolean(submittedQuery.trim()) &&
    (liveDraftQuery ?? activeQuery).trim() !== submittedQuery.trim();
  const staleDurationMs = currentTabExecution?.durationMs ?? durationMs;

  const selectedEventIndex = useMemo(() => {
    if (!selectedEvent) return -1;
    return rows.findIndex((row) => {
      if (row === selectedEvent) return true;
      return getExploreRowKey(row) === selectedEventKey;
    });
  }, [rows, selectedEvent, selectedEventKey]);

  const handleSelectPreviousEvent = useCallback(() => {
    if (selectedEventIndex > 0) {
      setSelectedEvent(rows[selectedEventIndex - 1]);
    }
  }, [rows, selectedEventIndex, setSelectedEvent]);

  const handleSelectNextEvent = useCallback(() => {
    if (selectedEventIndex >= 0 && selectedEventIndex < rows.length - 1) {
      setSelectedEvent(rows[selectedEventIndex + 1]);
    }
  }, [rows, selectedEventIndex, setSelectedEvent]);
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

  const handleMobileAddFilterFromFacet = useCallback(
    (field: string, operator: "=" | "!=", value: string) => {
      handleAddFilterFromFacet(field, operator, value);
      setFacetsOpen(false);
    },
    [handleAddFilterFromFacet],
  );

  const handleMobileGroupByFromFacet = useCallback(
    (field: string) => {
      handleGroupByFromFacet(field);
      setFacetsOpen(false);
    },
    [handleGroupByFromFacet],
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
    a.download = `loza-query-export-${Date.now()}.csv`;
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
    a.download = `loza-query-export-${Date.now()}.json`;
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
      setSelectedEvent(evt);
      setDrawerOpen(true);
    },
    [setSelectedEvent, setDrawerOpen],
  );

  const handleViewTrace = useCallback(
    (traceId: string) => {
      navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`);
    },
    [navigate],
  );

  const selectedEventId = useMemo(
    () => (selectedEvent ? String(selectedEvent.event_id || "") : undefined),
    [selectedEvent],
  );

  const handleReconstructCortex = useCallback(
    (id: string) => {
      navigate(`/incidents?incident_id=${encodeURIComponent(id)}`);
    },
    [navigate],
  );

  const handleSwitchTab = useCallback(
    (tabId: string) => {
      editorHandleRef.current?.flushDraft();
      setActiveTabId(tabId);
    },
    [setActiveTabId],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      if (tabId !== activeTabId) {
        editorHandleRef.current?.flushDraft();
      }
      closeTab(tabId);
    },
    [activeTabId, closeTab],
  );

  const handleAddTab = useCallback(() => {
    editorHandleRef.current?.flushDraft();
    addTab();
  }, [addTab]);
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

  // Convert row data to chart-friendly format only when the corresponding view is active
  const timeSeriesResult = useMemo(
    () =>
      effectiveView === "timeseries"
        ? buildExploreTimeSeriesData(rows, {
            xField: chartConfig.timeseries.xField,
            yFields: chartConfig.timeseries.yFields,
            seriesField: chartConfig.timeseries.seriesField || undefined,
          })
        : EMPTY_TIMESERIES_RESULT,
    [effectiveView, rows, chartConfig.timeseries]
  );

  const barResult = useMemo(
    () =>
      effectiveView === "bar"
        ? buildExploreBarData(rows, {
            xField: chartConfig.bar.xField,
            yFields: chartConfig.bar.yFields,
          })
        : EMPTY_BAR_RESULT,
    [effectiveView, rows, chartConfig.bar]
  );

  const pieResult = useMemo(
    () =>
      effectiveView === "pie"
        ? buildExplorePieData(rows, {
            categoryField: chartConfig.pie.categoryField,
            valueField: chartConfig.pie.valueField,
            topN: chartConfig.pie.topN,
          })
        : EMPTY_PIE_RESULT,
    [effectiveView, rows, chartConfig.pie]
  );

  const exportTooltip = isError
    ? "Export unavailable while query has errors"
    : rows.length === 0
    ? "No rows available to export"
    : undefined;

  const hasActiveQuery = activeQuery.trim().length > 0;
  const liveStateMatchesContext =
    liveCheckState.tabId === resolvedTabId &&
    liveCheckState.connection === activeConnection &&
    liveCheckState.scopeRevision === queryScopeRevision;
  const liveCheckStatus: LiveCheckStatus =
    !hasActiveQuery && (!liveStateMatchesContext || !liveCheckState.query.trim())
      ? "idle"
      : liveStateMatchesContext
        ? liveCheckState.status
        : "checking";
  const liveDiagnostics = liveStateMatchesContext ? liveCheckState.diagnostics : EMPTY_DIAGNOSTICS;
  const usingLiveDiagnostics = liveDiagnostics.length > 0;

  const diagnosticsSourceQuery = usingLiveDiagnostics
    ? liveCheckState.query
    : activeQuery.trim() === submittedQuery
      ? activeQuery
      : submittedQuery;
  const diagnosticsByteDelta = usingLiveDiagnostics
    ? 0
    : activeQuery.trim() === submittedQuery
      ? computeLeadingTrimByteOffset(activeQuery, submittedQuery)
      : 0;

  const serverDiagnostics = useMemo(() => {
    if (markersClearedByEdit || isFetching || !isError) {
      return EMPTY_DIAGNOSTICS;
    }
    if (!queryErrorDisplay?.diagnostics?.length) return EMPTY_DIAGNOSTICS;
    return queryErrorDisplay.diagnostics;
  }, [
    markersClearedByEdit,
    isFetching,
    isError,
    queryErrorDisplay,
  ]);

  const panelErrorDisplay: QueryErrorDisplay | null = usingLiveDiagnostics
    ? {
        title: "LQL Diagnostic Errors",
        messages: liveDiagnostics.map((d) => d.message),
        diagnostics: liveDiagnostics,
      }
    : queryErrorDisplay;

  const handleJumpToRange = useCallback((range: LqlMonacoRange) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.setPosition({
      lineNumber: range.startLineNumber,
      column: range.startColumn,
    });
    editor.setSelection(range);
    editor.revealRangeInCenter(range);
  }, []);
  return (
    <>
      <h1 className="sr-only">Explore</h1>
      <Tabs
        value={activeTabId}
        onValueChange={handleSwitchTab}
        className="flex flex-col min-h-[calc(100vh-8.75rem)] lg:h-[calc(100vh-8.75rem)] space-y-3 min-w-0"
      >
      {/* Top Header & Tab Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border pb-2 px-1">
        <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1">
          <TabsList className="h-auto bg-transparent border-0 p-0 gap-1.5">
            {orderedTabs.map((t) => {
              const isActive = t.id === resolvedTabId;
              const isEditing = editingTabId === t.id;
              const exec = tabExecution[t.id];
              const tabRowCount =
                exec?.pages && exec.pages.length > 0
                  ? exec.pages.reduce((sum, page) => sum + (page.rows?.length ?? 0), 0)
                  : exec?.data?.rows.length;
              return (
                <div
                  key={t.id}
                  role="presentation"
                  className={`flex items-center gap-1 rounded-md border transition-colors shrink-0 ${
                    isActive
                      ? "bg-card text-foreground border-primary/50 shadow-sm"
                      : "bg-muted/40 text-muted-foreground border-border/50 hover:bg-muted/70 hover:text-foreground"
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1.5 px-2.5 py-1">
                      {t.isPinned ? (
                        <Pin className="h-3 w-3 text-primary shrink-0" aria-label="Pinned tab" />
                      ) : (
                        <Terminal
                          className={`h-3 w-3 shrink-0 ${isActive ? "text-primary" : "text-muted-foreground"}`}
                          aria-hidden="true"
                        />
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
                      className="gap-1.5 pl-2.5 pr-1.5 py-1.5 text-xs font-medium rounded-none rounded-l-md border-0 shadow-none bg-transparent hover:bg-transparent text-inherit"
                    >
                      {t.isPinned ? (
                        <Pin className="h-3 w-3 text-primary shrink-0" aria-label="Pinned tab" />
                      ) : (
                        <Terminal
                          className={`h-3 w-3 shrink-0 ${isActive ? "text-primary" : "text-muted-foreground"}`}
                          aria-hidden="true"
                        />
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
                      {exec?.status === "running" ? (
                        <RefreshCw className="h-3 w-3 animate-spin text-primary shrink-0" aria-label="Running" />
                      ) : exec?.status === "error" ? (
                        <AlertTriangle className="h-3 w-3 text-destructive shrink-0" aria-label="Error" />
                      ) : tabRowCount !== undefined ? (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                            isActive
                              ? "bg-primary/20 text-violet-300"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {tabRowCount} rows
                        </span>
                      ) : null}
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
              setTabVisualMode(resolvedTabId, !isVisualMode);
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
            onRefresh={refetchQuery}
            isRefreshing={isFetching}
          />
        </div>
      </div>

      {/* Query Input Section (Monaco or Visual Builder) */}
      <TabsContent
        value={activeTabId}
        className="mt-0 flex-1 flex flex-col space-y-3 overflow-hidden"
      >
      {isVisualMode ? (
        <VisualQueryBuilder
          key={resolvedTabId}
          initialQuery={activeQuery}
          savedState={tabVisualState[resolvedTabId]}
          onStateChange={(state) => setTabVisualState(resolvedTabId, state)}
          availableCustomAttributes={availableCustomAttributes}
          onApply={(lql) => {
            setTabVisualMode(resolvedTabId, false);
            handleExecute(lql);
          }}
          onCancel={() => setTabVisualMode(resolvedTabId, false)}
        />
      ) : (
        <ExploreQueryEditor
          ref={editorHandleRef}
          tabId={resolvedTabId}
          storeQuery={activeQuery}
          activeDatabaseConnection={activeConnection}
          databaseConnections={databaseConnections}
          onDatabaseConnectionChange={handleConnectionChange}
          onPersistDraft={updateActiveTabQuery}
          onExecute={handleExecute}
          onCancel={cancelQuery}
          onEditorMount={handleEditorDidMount}
          onDraftEdit={handleDraftEdit}
          getCustomAttributes={getCustomAttributes}
          serverDiagnostics={serverDiagnostics}
          submittedQuery={submittedQuery}
          markersClearedByEdit={markersClearedByEdit}
          isLoading={isLoading}
          isFetching={isFetching}
          status={status}
          durationMs={durationMs}
          rowCount={rows.length}
          liveCheckStatus={liveCheckStatus}
          liveDiagnosticCount={liveDiagnostics.length}
          liveDiagnostics={liveDiagnostics}
          liveDiagnosticsQuery={liveStateMatchesContext ? liveCheckState.query : undefined}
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
              {isError
                ? `Showing error from previous run${
                    staleDurationMs !== undefined ? ` (${staleDurationMs}ms)` : ""
                  }.`
                : `Showing results from previous run (${
                    staleDurationMs !== undefined ? `${staleDurationMs}ms, ` : ""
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

      {/* Diagnostics / Error Panel (live check diagnostics, execution diagnostics, and generic/network failures) */}
      {panelErrorDisplay && (
        <DiagnosticsPanel
          errorDisplay={panelErrorDisplay}
          sourceQuery={diagnosticsSourceQuery}
          byteOffsetDelta={diagnosticsByteDelta}
          onJumpToRange={isVisualMode ? undefined : handleJumpToRange}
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
            key={resolvedTabId}
            events={rows}
            onAddFilter={handleAddFilterFromFacet}
            onGroupBy={handleGroupByFromFacet}
            isLoading={isLoading}
            isError={isError}
            errorMessage={errorMessage}
            onRetry={retryQuery}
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
                          if (!isDisabled) setTabActiveView(resolvedTabId, key);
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
                      selectedEventId={selectedEventId}
                      selectedEventKey={selectedEventKey}
                      selectedForDiff={diffEvents}
                      onToggleDiffSelect={toggleDiffEvent}
                      onClearDiff={clearDiffEvents}
                      isLoading={isLoading}
                      isError={isError}
                      errorMessage={errorMessage}
                      onRetry={retryQuery}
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
            open={drawerOpen}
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
            onAddToDiff={toggleDiffEvent}
            isSelectedForDiff={isSelectedForDiff(selectedEvent)}
          />
        )}
      </div>

      {/* Mobile Facet Sidebar Drawer */}
      <Sheet open={facetsOpen} onOpenChange={setFacetsOpen}>
        <SheetContent side="left" className="w-[85vw] max-w-xs p-0 pt-10 flex flex-col">
          <FacetSidebar
            key={resolvedTabId}
            events={rows}
            onAddFilter={handleMobileAddFilterFromFacet}
            onGroupBy={handleMobileGroupByFromFacet}
            isLoading={isLoading}
            isError={isError}
            errorMessage={errorMessage}
            onRetry={retryQuery}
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
          setDraftSnapshot(null);
          setMarkersClearedFor(null);
          clearEditorMarkers();
          executeQuery(q, undefined, targetConnection);
        }}
      />

      {!isDesktopViewport && (
        <EventDetailDrawer
          event={selectedEvent}
          open={drawerOpen}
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
          onAddToDiff={toggleDiffEvent}
          isSelectedForDiff={isSelectedForDiff(selectedEvent)}
        />
      )}

      <EventDiffModal
        events={diffEvents}
        open={diffModalOpen}
        onOpenChange={setDiffModalOpen}
        onClearDiff={clearDiffEvents}
      />

      <SaveQueryDialog
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        initialQuery={activeQuery}
        initialViewMode={activeView}
      />
      </Tabs>
    </>
  );
}
