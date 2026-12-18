import { useState, useCallback, useEffect, useMemo, useRef } from "react";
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
import { DiagnosticsPanel } from "@/components/lql/DiagnosticsPanel";
import { LqlCodeEditor } from "@/components/lql/LqlCodeEditor";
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
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LiveStatus } from "@/components/ui/live-status";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  Play,
  AlignLeft,
  Terminal,
  Zap,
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
  const {
    activeDatabaseConnection,
    setActiveDatabaseConnection,
    timeRange,
    setTimeRange,
    autoRefreshInterval,
  } = useAppStore();

  const {
    tabs,
    activeTabId,
    tabExecution,
    tabVisualState,
    pinnedFacets,
    addTab,
    closeTab,
    setActiveTabId,
    updateActiveTabQuery,
    setTabActiveView,
    setTabVisualMode,
    setTabVisualState,
    togglePinFacet,
    getActiveQuery,
  } = useQueryStore();

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const resolvedTabId = activeTab?.id ?? activeTabId;
  const activeQuery = activeTab?.query ?? getActiveQuery();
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
  const diffScopeKey = `${resolvedTabId}:${currentExecution.submittedQuery}`;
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

  const diffEvents = diffState.query === diffScopeKey ? diffState.events : [];
  const diffModalOpen = diffModalState.query === diffScopeKey && diffModalState.open;
  const setDiffModalOpen = useCallback(
    (open: boolean) => setDiffModalState({ query: diffScopeKey, open }),
    [diffScopeKey],
  );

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
  }, []);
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
      if (!trimmed) {
        void store.executeTabQuery(tabId, "", activeDatabaseConnection || undefined);
        return;
      }
      const effectiveRange = rangeOverride ?? useAppStore.getState().timeRange;
      const scoped = applyTimeRangeToLql(trimmed, effectiveRange);
      void store.executeTabQuery(
        tabId,
        scoped.query,
        activeDatabaseConnection || undefined,
        1000,
        scoped.parameters,
      );
    },
    [activeDatabaseConnection],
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

  const rows = useMemo(
    () => currentExecution.data?.rows ?? [],
    [currentExecution.data]
  );
  const columns = useMemo(
    () => currentExecution.data?.columns ?? [],
    [currentExecution.data]
  );
  const isRunning = currentExecution.status === "running";

  // Extract valid dynamic attrs.* keys from the active tab's loaded events
  const customAttributes = useMemo(() => extractCustomAttributes(rows), [rows]);
  const customAttributesRef = useRef<string[]>(customAttributes);
  useEffect(() => {
    customAttributesRef.current = customAttributes;
  }, [customAttributes]);

  const clearEditorMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel?.();
    if (monaco && model && typeof monaco.editor?.setModelMarkers === "function") {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  // Execute query handler — always forces a fresh /lql/query request for the active tab
  const handleExecute = useCallback(
    (queryOverride?: string) => {
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const current = (queryOverride ?? store.getActiveQuery()).trim();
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
    [activeDatabaseConnection, setSearchParams, executeScopedTabQuery, clearEditorMarkers]
  );

  const handleExecuteRef = useRef(handleExecute);
  useEffect(() => {
    handleExecuteRef.current = handleExecute;
  }, [handleExecute]);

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

  // Format query handler (triggers Monaco DocumentFormattingEditProvider)
  const handleFormat = useCallback(() => {
    void editorRef.current?.getAction("editor.action.formatDocument")?.run();
  }, []);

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
        setSaveDialogOpen(true);
      });
    }
  }, []);

  const queryErrorDisplay = useMemo(
    () => resolveQueryError(currentExecution.error),
    [currentExecution.error]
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
      byteDelta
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
  const applyAndExecuteQuery = useCallback(
    (nextQuery: string) => {
      updateActiveTabQuery(nextQuery);
      if (editorRef.current && editorRef.current.getValue() !== nextQuery) {
        editorRef.current.setValue(nextQuery);
      }
      handleExecute(nextQuery);
    },
    [updateActiveTabQuery, handleExecute]
  );

  const activeQueryChips = useMemo(() => extractLqlQueryChips(activeQuery), [activeQuery]);
  // Stage-aware filter & group-by injection (FacetSidebar, EventDataGrid, EventDetailDrawer)
  const handleAddFilterFromFacet = useCallback(
    (field: string, operator: "=" | "!=", value: string) => {
      let newQuery: string;
      try {
        newQuery = insertLqlFilter(getActiveQuery(), field, operator, value);
      } catch (error) {
        toast.error(`Cannot add filter: ${error instanceof Error ? error.message : "invalid field"}`);
        return;
      }
      applyAndExecuteQuery(newQuery);
      toast.success(`Filter applied: ${field} ${operator} ${value}`);
    },
    [getActiveQuery, applyAndExecuteQuery]
  );

  const handleGroupByFromFacet = useCallback(
    (field: string) => {
      const previousQuery = getActiveQuery();
      let rewritten: { query: string; replacedSummarize: boolean };
      try {
        rewritten = applyLqlGroupByStage(previousQuery, field);
      } catch (error) {
        toast.error(`Cannot group by: ${error instanceof Error ? error.message : "invalid field"}`);
        return;
      }
      applyAndExecuteQuery(rewritten.query);
      if (rewritten.replacedSummarize) {
        toast.success(`Grouped by ${field}`, {
          description: "Replaced existing aggregation stage.",
          action: {
            label: "Undo",
            onClick: () => {
              applyAndExecuteQuery(previousQuery);
            },
          },
        });
      } else {
        toast.success(`Grouped by ${field}`);
      }
    },
    [getActiveQuery, applyAndExecuteQuery]
  );

  const handleRemoveQueryChip = (stageIndex: number) => {
    const nextQuery = removeLqlStageAt(getActiveQuery(), stageIndex);
    applyAndExecuteQuery(nextQuery);
  };

  const handleClearAllQueryChips = () => {
    const nextQuery = clearLqlFilterAndGroupStages(getActiveQuery());
    applyAndExecuteQuery(nextQuery);
  };

  const handleExportCsv = () => {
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
  };

  const handleExportJson = () => {
    if (rows.length === 0) return;
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `loza-query-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported results to JSON");
  };

  const handleShareQuery = () => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    toast.success("Share link copied to clipboard");
  };

  const handleToggleDiff = (event: LozaEvent | Record<string, unknown>) => {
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
  };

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

  const timeSeriesResult = useMemo(
    () =>
      buildExploreTimeSeriesData(rows, {
        xField: chartConfig.timeseries.xField,
        yFields: chartConfig.timeseries.yFields,
        seriesField: chartConfig.timeseries.seriesField || undefined,
      }),
    [rows, chartConfig.timeseries]
  );

  const barResult = useMemo(
    () =>
      buildExploreBarData(rows, {
        xField: chartConfig.bar.xField,
        yFields: chartConfig.bar.yFields,
      }),
    [rows, chartConfig.bar]
  );

  const pieResult = useMemo(
    () =>
      buildExplorePieData(rows, {
        categoryField: chartConfig.pie.categoryField,
        valueField: chartConfig.pie.valueField,
        topN: chartConfig.pie.topN,
      }),
    [rows, chartConfig.pie]
  );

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
        onValueChange={setActiveTabId}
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
                    <button
                      type="button"
                      aria-label={`Close ${t.title}`}
                      onClick={() => closeTab(t.id)}
                      className="text-muted-foreground hover:text-destructive p-1 mr-1 rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </TabsList>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => addTab()}
            className="h-7 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Tab
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const next = !isVisualMode;
              if (next) setEditorReady(false);
              setTabVisualMode(resolvedTabId, next);
            }}
            className={`h-7 text-xs gap-1.5 ${isVisualMode ? "bg-primary/20 text-primary border-primary/40" : ""}`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {isVisualMode ? "Monaco Mode" : "Visual Builder"}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setSaveDialogOpen(true)}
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
            applyAndExecuteQuery(lql);
          }}
          onCancel={() => setTabVisualMode(resolvedTabId, false)}
        />
      ) : (
        <Card className="bg-card border-border shadow-sm flex-shrink-0">
          <CardContent className="p-3">
            <LqlCodeEditor
              value={activeQuery}
              onChange={(val) => {
                updateActiveTabQuery(val);
                setMarkersClearedByEdit(true);
                clearEditorMarkers();
              }}
              ariaLabel="LQL query editor"
              editorClassName="h-28"
              onMount={handleEditorDidMount}
              onExecute={() => handleExecute()}
              renderFooter={({ tabFocusToggle }) => (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <select
                      aria-label="Database connection"
                      value={activeDatabaseConnection}
                      onChange={(event) => setActiveDatabaseConnection(event.target.value)}
                      className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-xs"
                    >
                      <option value="">Primary connection</option>
                      {databaseConnections.map((connection) => (
                        <option key={connection.name} value={connection.name}>
                          {connection.name} ({connection.backend})
                        </option>
                      ))}
                    </select>
                    <Button
                      onClick={() => handleExecute()}
                      disabled={isRunning}
                      size="sm"
                      className="h-8 gap-1.5 bg-primary text-primary-foreground font-semibold shrink-0"
                    >
                      {isRunning ? (
                        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                      )}
                      {isRunning ? "Running..." : "Run LQL"}
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleFormat}
                      title="Format LQL (Shift+Alt+F)"
                      className="h-8 gap-1.5 text-xs shrink-0"
                    >
                      <AlignLeft className="h-3.5 w-3.5" />
                      Format
                    </Button>

                    <span className="hidden sm:flex text-[11px] text-muted-foreground items-center gap-1">
                      <kbd className="px-1.5 py-0.5 rounded border border-border bg-muted/60 text-[10px] font-mono">
                        Ctrl
                      </kbd>
                      <span>+</span>
                      <kbd className="px-1.5 py-0.5 rounded border border-border bg-muted/60 text-[10px] font-mono">
                        Enter
                      </kbd>
                    </span>

                    {tabFocusToggle}
                  </div>

                  <LiveStatus
                    busy={isRunning}
                    className="flex items-center gap-3 text-xs text-muted-foreground shrink-0"
                  >
                    {isRunning && (
                      <span className="sr-only">Running LQL query...</span>
                    )}
                    {currentExecution.data?.duration_ms !== undefined && (
                      <div className="flex items-center gap-1 font-mono">
                        <Zap aria-hidden="true" className="h-3.5 w-3.5 text-status-warning" />
                        <span>{currentExecution.data.duration_ms}ms</span>
                      </div>
                    )}
                    <span className="font-mono text-foreground">{rows.length} rows</span>
                    {currentExecution.lastExecutedAt !== null && !isRunning && (
                      <span className="text-[11px] text-muted-foreground hidden sm:inline">
                        • Updated
                      </span>
                    )}
                  </LiveStatus>
                </div>
              )}
            />
          </CardContent>
        </Card>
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

              <div className="flex items-center flex-wrap gap-1 bg-muted p-0.5 rounded-md max-w-full">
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
                      <button
                        type="button"
                        disabled={isDisabled}
                        aria-selected={isSelected}
                        aria-disabled={isDisabled}
                        onClick={() => {
                          if (!isDisabled) setTabActiveView(resolvedTabId, key);
                        }}
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded font-medium transition-colors whitespace-nowrap ${
                          isDisabled
                            ? "text-muted-foreground opacity-40 cursor-not-allowed"
                            : isSelected
                              ? "bg-primary/15 text-primary border border-primary/30 shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{label}</span>
                      </button>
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
          <div className="flex-1 overflow-auto p-2 min-w-0">
            {effectiveView === "table" && (
              <EventDataGrid
                events={rows}
                columns={columns}
                onSelectEvent={(evt) => {
                  setSelectedEvent(evt);
                  setDrawerOpen(true);
                }}
                onViewTrace={(traceId) => navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`)}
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
                </div>
              </div>
            )}

            {effectiveView === "bar" && (
              <div className="h-full min-h-[340px] p-3 flex flex-col">
                <div className="flex-1 min-h-[320px]">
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
                </div>
              </div>
            )}

            {effectiveView === "pie" && (
              <div className="h-full min-h-[340px] p-3 flex flex-col">
                <div className="flex-1 min-h-[320px]">
                  <PieChart
                    data={pieResult.data}
                    height={340}
                    title="Distribution Pie Chart"
                    titleAs="h2"
                    enableTableToggle
                  />
                </div>
              </div>
            )}

            {effectiveView === "json" && (
              <pre className="p-4 rounded-lg bg-muted/40 font-mono text-xs text-foreground overflow-auto h-full leading-relaxed border border-border">
                {JSON.stringify(rows, null, 2)}
              </pre>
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
            onViewTrace={(traceId) => navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`)}
            onReconstructCortex={(id) => navigate(`/incidents?incident_id=${encodeURIComponent(id)}`)}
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
        onSelectSnippet={(q) => {
          applyAndExecuteQuery(q);
        }}
      />

      <QueryHistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onSelectQuery={(q) => {
          applyAndExecuteQuery(q);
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
          onViewTrace={(traceId) => navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`)}
          onReconstructCortex={(id) => navigate(`/incidents?incident_id=${encodeURIComponent(id)}`)}
          onAddToDiff={handleToggleDiff}
        />
      )}

      <EventDiffModal
        events={diffEvents}
        open={diffModalOpen}
        onOpenChange={setDiffModalOpen}
        onClearDiff={() => setDiffState({ query: diffScopeKey, events: [] })}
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
