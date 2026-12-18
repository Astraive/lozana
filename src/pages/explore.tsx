import { lazy, Suspense, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import type { OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections } from "@/lib/api/events";
import { isAbortError } from "@/lib/api/errors";
import { shouldSyncUrlQuery, resolveQueryError } from "@/lib/page-logic";
import {
  useQueryStore,
  EMPTY_TAB_EXECUTION,
} from "@/stores/query.store";
import type { ExploreViewMode } from "@/stores/saved-queries.store";
import { useAppStore } from "@/stores/app.store";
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
import { initializeLqlMonaco } from "@/lib/lql/setup";
import { extractCustomAttributes } from "@/lib/lql/completion-provider";
import {
  LQL_MARKER_OWNER,
  computeLeadingTrimByteOffset,
  diagnosticsToMonacoMarkers,
  type LqlMonacoRange,
} from "@/lib/lql/diagnostics";
import {
  applyTimeRangeToLql,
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
import { EventDataGrid, getStableRowKey } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { VirtualizedJsonView } from "@/components/explorer/VirtualizedJsonView";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent } from "@/components/ui/sheet";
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
  RefreshCw,
  Bookmark,
  Filter,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";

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

const EMPTY_ROWS: Record<string, unknown>[] = [];
const EMPTY_COLUMNS: string[] = [];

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
  const setActiveDatabaseConnection = useAppStore((s) => s.setActiveDatabaseConnection);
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
  const setTabActiveView = useQueryStore((s) => s.setTabActiveView);
  const setTabVisualMode = useQueryStore((s) => s.setTabVisualMode);
  const setTabVisualState = useQueryStore((s) => s.setTabVisualState);
  const togglePinFacet = useQueryStore((s) => s.togglePinFacet);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const resolvedTabId = activeTab?.id ?? activeTabId;
  const activeQuery = activeTab?.query ?? "from events | limit 100";
  const activeView: ExploreViewMode = activeTab?.activeView ?? "table";
  const isVisualMode = Boolean(activeTab?.isVisualMode);
  const currentExecution = tabExecution[resolvedTabId] ?? EMPTY_TAB_EXECUTION;

  // Drawers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<LozaEvent | Record<string, unknown> | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const diffScopeKey = `${queryScopeRevision}:${resolvedTabId}:${currentExecution.submittedQuery}`;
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
  const [diffState, setDiffState] = useState<{
    query: string;
    events: (LozaEvent | Record<string, unknown>)[];
  }>({ query: diffScopeKey, events: [] });
  const [diffModalState, setDiffModalState] = useState<{
    query: string;
    open: boolean;
  }>({ query: diffScopeKey, open: false });

  const diffEvents = useMemo(
    () => (diffState.query === diffScopeKey ? diffState.events : EMPTY_ROWS),
    [diffState, diffScopeKey],
  );
  const diffModalOpen = diffModalState.query === diffScopeKey && diffModalState.open;
  const setDiffModalOpen = useCallback(
    (open: boolean) => setDiffModalState({ query: diffScopeKey, open }),
    [diffScopeKey],
  );

  const editorHandleRef = useRef<ExploreQueryEditorHandle | null>(null);
  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
  const lastSyncedUrlQueryRef = useRef<string | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const [markersClearedByEdit, setMarkersClearedByEdit] = useState(false);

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
  }, [collectorUrl, apiKey, activeCollector, activeEnvironment]);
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

  const executeScopedTabQuery = useCallback(
    (tabId: string, rawQuery: string, rangeOverride?: TimeRange) => {
      const store = useQueryStore.getState();
      const trimmed = rawQuery.trim();
      const connection = useAppStore.getState().activeDatabaseConnection || undefined;
      if (!trimmed) {
        void store.executeTabQuery(tabId, "", connection);
        return;
      }
      const effectiveRange = rangeOverride ?? useAppStore.getState().timeRange;
      const scoped = applyTimeRangeToLql(trimmed, effectiveRange);
      void store.executeTabQuery(
        tabId,
        scoped.query,
        connection,
        1000,
        scoped.parameters,
      );
    },
    [],
  );

  const handleTimeRangeChange = useCallback(
    (nextRange: TimeRange) => {
      setTimeRange(nextRange);
      setSearchParams(
        (prev) => writeTimeRangeToSearchParams(prev, nextRange),
        { replace: true },
      );
      const store = useQueryStore.getState();
      const current = store.getActiveQuery().trim();
      if (current) {
        executeScopedTabQuery(store.activeTabId, current, nextRange);
      }
    },
    [setTimeRange, setSearchParams, executeScopedTabQuery],
  );

  const rows = currentExecution.data?.rows ?? EMPTY_ROWS;
  const columns = currentExecution.data?.columns ?? EMPTY_COLUMNS;
  const isRunning = currentExecution.status === "running";

  // Extract valid dynamic attrs.* keys from the active tab's loaded events
  const customAttributes = useMemo(() => extractCustomAttributes(rows), [rows]);
  const customAttributesRef = useRef<string[]>(customAttributes);
  useEffect(() => {
    customAttributesRef.current = customAttributes;
  }, [customAttributes]);

  const handleCancel = useCallback(() => {
    useQueryStore.getState().cancelTabExecution(resolvedTabId);
  }, [resolvedTabId]);

  const clearEditorMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel?.();
    if (monaco && model && typeof monaco.editor?.setModelMarkers === "function") {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  // Execute query handler — always forces a fresh /lql/query request for the active tab
  const handleExecute = useCallback(
    (explicitQuery?: string) => {
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const raw =
        explicitQuery !== undefined
          ? explicitQuery
          : (editorHandleRef.current?.flushDraft() ?? store.getActiveQuery());
      const current = raw.trim();
      if (explicitQuery !== undefined) {
        updateActiveTabQuery(explicitQuery);
        editorHandleRef.current?.setDraft(explicitQuery);
      }
      if (!current) {
        void store.executeTabQuery(tabId, "", activeDatabaseConnection || undefined);
        clearEditorMarkers();
        return;
      }
      setMarkersClearedByEdit(false);
      clearEditorMarkers();
      lastSyncedUrlQueryRef.current = current;
      const effectiveRange = useAppStore.getState().timeRange;
      setSearchParams((prev) => {
        const next = writeTimeRangeToSearchParams(prev, effectiveRange);
        next.set("q", current);
        return next;
      });
      executeScopedTabQuery(tabId, current, effectiveRange);
    },
    [
      activeDatabaseConnection,
      setSearchParams,
      updateActiveTabQuery,
      executeScopedTabQuery,
      clearEditorMarkers,
    ],
  );

  const handleExecuteRef = useRef(handleExecute);
  useEffect(() => {
    handleExecuteRef.current = handleExecute;
  }, [handleExecute]);

  // Re-run only the active tab when connection/query scope changes while mounted.
  // All tabs' cached results and in-flight requests are already cleared by useQueryStore.
  const lastQueryScopeRevisionRef = useRef(queryScopeRevision);
  useEffect(() => {
    if (lastQueryScopeRevisionRef.current === queryScopeRevision) return;
    lastQueryScopeRevisionRef.current = queryScopeRevision;

    setSelectedEvent(null);
    setDrawerOpen(false);
    clearEditorMarkers();

    const store = useQueryStore.getState();
    const tabId = store.activeTabId;
    const current = (editorHandleRef.current?.getDraft() ?? store.getActiveQuery()).trim();
    if (current) {
      executeScopedTabQuery(tabId, current);
    }
  }, [queryScopeRevision, clearEditorMarkers, executeScopedTabQuery]);

  // Auto-refresh polling for the active tab when a relative time range is active
  useEffect(() => {
    if (autoRefreshInterval <= 0 || timeRange.type !== "relative") return;
    const timer = window.setInterval(() => {
      handleExecuteRef.current();
    }, autoRefreshInterval * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshInterval, timeRange.type]);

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

  // Keep the active tab aligned with a query supplied by navigation, but only
  // when the URL actually changes. Reacting to activeQuery here clobbers a
  // newly switched/created tab with the stale URL value.
  const handledRunTabIdRef = useRef<string | null>(null);
  const hasAutoRunInitialRef = useRef(false);

  useEffect(() => {
    const urlRange = parseTimeRangeFromSearchParams(searchParams) ?? useAppStore.getState().timeRange;
    const navState = location.state as { runTabId?: string } | null;
    if (navState?.runTabId && navState.runTabId !== handledRunTabIdRef.current) {
      handledRunTabIdRef.current = navState.runTabId;
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const targetTab = store.tabs.find((t) => t.id === navState.runTabId);
      if (targetTab) {
        store.setActiveTabId(targetTab.id);
        executeScopedTabQuery(targetTab.id, targetTab.query, urlRange);
      }
      return;
    }

    if (shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) {
      lastSyncedUrlQueryRef.current = urlQuery;
      hasAutoRunInitialRef.current = true;
      updateActiveTabQuery(urlQuery);
      const store = useQueryStore.getState();
      executeScopedTabQuery(store.activeTabId, urlQuery, urlRange);
      return;
    }

    if (!hasAutoRunInitialRef.current) {
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const exec = store.getTabExecution(tabId);
      const initial = store.getActiveQuery().trim();
      if (exec.status === "idle" && initial) {
        executeScopedTabQuery(tabId, initial, urlRange);
      }
    }
  }, [urlQuery, searchParams, location.state, updateActiveTabQuery, executeScopedTabQuery]);

  // Monaco Editor Mount
  const handleEditorDidMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    initializeLqlMonaco(monaco, () =>
      customAttributesRef.current.length > 0
        ? customAttributesRef.current
        : useQueryStore.getState().cachedAttributes
    );
    setEditorReady(true);

    // Keyboard shortcut: Ctrl+S or Cmd+S to save query
    if (typeof editor?.addCommand === "function" && monaco?.KeyMod && monaco?.KeyCode) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        editorHandleRef.current?.flushDraft();
        setSaveDialogOpen(true);
      });
    }
  }, []);

  const handleDraftEdit = useCallback(() => {
    setMarkersClearedByEdit(true);
    clearEditorMarkers();
  }, [clearEditorMarkers]);

  const queryErrorDisplay = useMemo(
    () => resolveQueryError(currentExecution.error),
    [currentExecution.error],
  );

  // Sync server LQL diagnostics to Monaco inline markers and clear stale markers
  useEffect(() => {
    if (!editorReady) return;
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel?.();
    if (!monaco || !model || typeof monaco.editor?.setModelMarkers !== "function") return;

    const diagnostics = queryErrorDisplay?.diagnostics;
    const modelValue = model.getValue();
    if (
      markersClearedByEdit ||
      isRunning ||
      currentExecution.status !== "error" ||
      !diagnostics ||
      diagnostics.length === 0 ||
      modelValue.trim() !== currentExecution.submittedQuery
    ) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
      return;
    }

    const byteDelta = computeLeadingTrimByteOffset(modelValue, currentExecution.submittedQuery);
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
    isRunning,
    currentExecution.status,
    currentExecution.submittedQuery,
    queryErrorDisplay,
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

  const selectedEventIndex = selectedEvent
    ? rows.findIndex((row) => {
        if (row === selectedEvent) return true;
        return getStableRowKey(row) === getStableRowKey(selectedEvent);
      })
    : -1;

  const handleSelectPreviousEvent = useCallback(() => {
    if (selectedEventIndex > 0) {
      setSelectedEvent(rows[selectedEventIndex - 1]);
    }
  }, [rows, selectedEventIndex]);

  const handleSelectNextEvent = useCallback(() => {
    if (selectedEventIndex >= 0 && selectedEventIndex < rows.length - 1) {
      setSelectedEvent(rows[selectedEventIndex + 1]);
    }
  }, [rows, selectedEventIndex]);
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
    if (rows.length === 0) return;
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
  }, [rows, columns]);

  const handleExportJson = useCallback(() => {
    if (rows.length === 0) return;
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `loza-query-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported results to JSON");
  }, [rows]);

  const handleShareQuery = useCallback(() => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    toast.success("Share link copied to clipboard");
  }, []);

  const handleSelectEvent = useCallback((evt: LozaEvent | Record<string, unknown>) => {
    setSelectedEvent(evt);
    setDrawerOpen(true);
  }, []);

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
    setDiffState({ query: diffScopeKey, events: [] });
  }, [diffScopeKey]);

  const handleToggleDiff = useCallback(
    (event: LozaEvent | Record<string, unknown>) => {
      const rowKey = getStableRowKey(event);
      setDiffState((prev) => {
        const current = prev.query === diffScopeKey ? prev.events : [];
        const exists = current.some((e) => getStableRowKey(e) === rowKey);
        if (exists) {
          return {
            query: diffScopeKey,
            events: current.filter((e) => getStableRowKey(e) !== rowKey),
          };
        }
        if (current.length >= 2) {
          return {
            query: diffScopeKey,
            events: [current[1], event],
          };
        }
        return {
          query: diffScopeKey,
          events: [...current, event],
        };
      });
    },
    [diffScopeKey],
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
      editorHandleRef.current?.flushDraft();
      closeTab(tabId);
    },
    [closeTab],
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

  const diagnosticsSourceQuery =
    activeQuery.trim() === currentExecution.submittedQuery
      ? activeQuery
      : currentExecution.submittedQuery;
  const diagnosticsByteDelta =
    activeQuery.trim() === currentExecution.submittedQuery
      ? computeLeadingTrimByteOffset(activeQuery, currentExecution.submittedQuery)
      : 0;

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
            {tabs.map((t) => {
              const isActive = t.id === resolvedTabId;
              const exec = tabExecution[t.id];
              const tabRowCount = exec?.data?.rows.length;
              return (
                <div
                  key={t.id}
                  role="presentation"
                  className={`flex items-center rounded-md border transition-colors shrink-0 ${
                    isActive
                      ? "bg-card text-foreground border-primary/50 shadow-sm"
                      : "bg-muted/40 text-muted-foreground border-border/50 hover:bg-muted/70 hover:text-foreground"
                  }`}
                >
                  <TabsTrigger
                    value={t.id}
                    className="gap-2 px-3 py-1.5 text-xs font-medium rounded-none rounded-l-md border-0 shadow-none bg-transparent hover:bg-transparent text-inherit"
                  >
                    <Terminal
                      className={`h-3 w-3 ${isActive ? "text-primary" : "text-muted-foreground"}`}
                      aria-hidden="true"
                    />
                    <span>{t.title}</span>
                    {exec?.status === "running" ? (
                      <RefreshCw className="h-3 w-3 animate-spin text-primary" aria-label="Running" />
                    ) : exec?.status === "error" ? (
                      <AlertTriangle className="h-3 w-3 text-destructive" aria-label="Error" />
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
                    {t.isPinned && <Pin className="h-2.5 w-2.5 text-primary" aria-hidden="true" />}
                  </TabsTrigger>
                  {tabs.length > 1 && (
                    <IconButton
                      label={`Close ${t.title}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCloseTab(t.id)}
                      className="h-auto w-auto text-muted-foreground hover:text-destructive p-1 mr-1 rounded"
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
              const next = !isVisualMode;
              if (next) setEditorReady(false);
              setTabVisualMode(resolvedTabId, next);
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
              onClick={() => setDiffModalOpen(true)}
              className="h-7 text-xs gap-1.5 bg-purple-600 hover:bg-purple-700 text-white"
            >
              <Split className="h-3.5 w-3.5" />
              Compare ({diffEvents.length})
            </Button>
          )}

          <div className="h-5 w-px bg-border mx-0.5" aria-hidden="true" />

          <TimeRangePicker value={timeRange} onChange={handleTimeRangeChange} />

          <AutoRefreshControl
            onRefresh={() => {
              handleExecute();
            }}
            isRefreshing={isRunning}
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
          availableCustomAttributes={customAttributes}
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
          activeDatabaseConnection={activeDatabaseConnection}
          databaseConnections={databaseConnections}
          onDatabaseConnectionChange={setActiveDatabaseConnection}
          onPersistDraft={updateActiveTabQuery}
          onExecute={handleExecute}
          onCancel={handleCancel}
          onEditorMount={handleEditorDidMount}
          onDraftEdit={handleDraftEdit}
          isLoading={isRunning}
          durationMs={currentExecution.data?.duration_ms}
          rowCount={rows.length}
        />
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

      {/* Results Workspace: Facet Sidebar + Visualizations + Docked Inspector */}
      <div className="flex-1 flex gap-3 min-h-0 overflow-hidden min-w-0">
        {/* Desktop Facet Discovery Sidebar */}
        <div className="hidden lg:flex shrink-0 h-full">
          <FacetSidebar
            key={resolvedTabId}
            events={rows}
            onAddFilter={handleAddFilterFromFacet}
            onGroupBy={handleGroupByFromFacet}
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
              <Button variant="outline" size="sm" onClick={handleExportCsv} className="h-7 text-xs gap-1">
                <Download className="h-3 w-3" />
                CSV
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportJson} className="h-7 text-xs gap-1">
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
            {isRunning && (
              <div
                role="progressbar"
                aria-label="Running LQL query"
                className="absolute top-0 left-0 right-0 h-[2px] bg-primary/20 z-30 overflow-hidden"
              >
                <div className="h-full w-1/2 bg-gradient-to-r from-purple-600 via-fuchsia-400 to-purple-500 animate-progress-indeterminate" />
              </div>
            )}

            {isRunning && rows.length === 0 ? (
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
                    isRunning ? "opacity-45 select-none" : ""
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
                      selectedEventId={selectedEvent ? getStableRowKey(selectedEvent) : undefined}
                      selectedForDiff={diffEvents}
                      onToggleDiffSelect={handleToggleDiff}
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

                {isRunning && (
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
            onAddToDiff={handleToggleDiff}
          />
        )}
      </div>

      {/* Mobile Facet Sidebar Drawer */}
      <Sheet open={facetsOpen} onOpenChange={setFacetsOpen}>
        <SheetContent side="left" className="w-[85vw] max-w-xs p-0 pt-10 flex flex-col">
          <FacetSidebar
            key={resolvedTabId}
            events={rows}
            onAddFilter={(field, op, value) => {
              handleAddFilterFromFacet(field, op, value);
              setFacetsOpen(false);
            }}
            onGroupBy={(field) => {
              handleGroupByFromFacet(field);
              setFacetsOpen(false);
            }}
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
        onSelectQuery={handleExecute}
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
          onAddToDiff={handleToggleDiff}
        />
      )}

      <EventDiffModal
        events={diffEvents}
        open={diffModalOpen}
        onOpenChange={setDiffModalOpen}
        onClearDiff={handleClearDiff}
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
