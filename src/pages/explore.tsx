import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections, type LqlDiagnostic } from "@/lib/api/events";
import { isAbortError } from "@/lib/api/errors";
import { shouldSyncUrlQuery, resolveQueryError } from "@/lib/page-logic";
import { useQueryEvents } from "@/lib/hooks";
import { useQueryStore } from "@/stores/query.store";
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
import {
  LQL_MARKER_OWNER,
  computeLeadingTrimByteOffset,
  diagnosticsToMonacoMarkers,
  extractCustomAttributes,
  mergeDiagnostics,
  resolveDiagnostics,
  type LqlMonacoRange,
  type ResolvedLqlDiagnostic,
} from "@/lib/lql/diagnostics";
import { validateLqlWithWasm } from "@/lib/lql/wasm-validator";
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
  AlertCircle,
  RefreshCw,
  Filter,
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
  const {
    activeDatabaseConnection,
    setActiveDatabaseConnection,
    timeRange,
    setTimeRange,
  } = useAppStore();

  const {
    tabs,
    activeTabId,
    pinnedFacets,
    addTab,
    closeTab,
    setActiveTabId,
    updateActiveTabQuery,
    togglePinFacet,
    addHistoryEntry,
    cacheAttributesFromRows,
    getActiveQuery,
  } = useQueryStore();

  const activeQuery = getActiveQuery();

  const initialQuery = urlQuery || activeQuery;
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [queryEnabled, setQueryEnabled] = useState(Boolean(initialQuery));
  const [isVisualMode, setIsVisualMode] = useState(false);
  const [activeView, setActiveView] = useState<ExploreViewKey>("table");

  // Drawers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<LozaEvent | Record<string, unknown> | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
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
  }>({ query: initialQuery, events: [] });
  const [diffModalState, setDiffModalState] = useState<{
    query: string;
    open: boolean;
  }>({ query: initialQuery, open: false });

  const diffEvents = diffState.query === submittedQuery ? diffState.events : [];
  const diffModalOpen = diffModalState.query === submittedQuery && diffModalState.open;
  const setDiffModalOpen = useCallback(
    (open: boolean) => setDiffModalState({ query: submittedQuery, open }),
    [submittedQuery],
  );

  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
  const customAttrsRef = useRef<string[]>([]);
  const [editorReady, setEditorReady] = useState(false);
  const [markersClearedByEdit, setMarkersClearedByEdit] = useState(false);
  const [wasmDiagnostics, setWasmDiagnostics] = useState<LqlDiagnostic[]>([]);
  const [activeDiagnosticIndex, setActiveDiagnosticIndex] = useState(0);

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

  // Scope LQL with the active global time range at execution time without
  // mutating the raw query text inside the Monaco editor.
  const scopedExecution = useMemo(
    () => applyTimeRangeToLql(submittedQuery, timeRange),
    [submittedQuery, timeRange],
  );

  const queryResult = useQueryEvents(
    scopedExecution.query,
    scopedExecution.parameters,
    1000,
    queryEnabled,
    activeDatabaseConnection || undefined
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

  const clearEditorMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (monaco && model) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  // Execute query handler — accepts an optional query override to avoid
  // racing Zustand state reads immediately after updateActiveTabQuery().
  const handleExecute = useCallback(
    (queryOverride?: string) => {
      const current = (queryOverride ?? getActiveQuery()).trim();
      if (!current) {
        setQueryEnabled(false);
        clearEditorMarkers();
        return;
      }
      setMarkersClearedByEdit(false);
      clearEditorMarkers();
      setSubmittedQuery(current);
      setQueryEnabled(true);
      setSearchParams((prev) => {
        const next = writeTimeRangeToSearchParams(prev, timeRange);
        next.set("q", current);
        return next;
      });
    },
    [getActiveQuery, setSearchParams, clearEditorMarkers, timeRange]
  );

  // Record history and cache discovered attrs.* keys on query result
  useEffect(() => {
    if (queryResult.isSuccess && queryResult.data) {
      addHistoryEntry({
        query: submittedQuery,
        durationMs: queryResult.data.duration_ms || 0,
        rowCount: queryResult.data.rows?.length || 0,
      });
      if (queryResult.data.rows?.length) {
        cacheAttributesFromRows(queryResult.data.rows);
      }
    } else if (queryResult.isError) {
      addHistoryEntry({
        query: submittedQuery,
        durationMs: 0,
        rowCount: 0,
        error: queryResult.error?.message || "Execution error",
      });
    }
  }, [
    queryResult.data,
    queryResult.isSuccess,
    queryResult.isError,
    queryResult.error,
    submittedQuery,
    addHistoryEntry,
    cacheAttributesFromRows,
  ]);

  // Format query handler (triggers Monaco DocumentFormattingEditProvider)
  const handleFormat = useCallback(() => {
    void editorRef.current?.getAction("editor.action.formatDocument")?.run();
  }, []);

  // Monaco Editor Mount
  const handleEditorDidMount = useCallback(
    (editor: MonacoType.editor.IStandaloneCodeEditor, monaco: typeof MonacoType) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      initializeLqlMonaco(monaco, () => {
        const cached = useQueryStore.getState().cachedAttributes;
        const current = customAttrsRef.current;
        if (current.length === 0) return cached;
        if (cached.length === 0) return current;
        return Array.from(new Set([...cached, ...current])).sort();
      });
      setEditorReady(true);
    },
    []
  );

  const queryErrorDisplay = useMemo(
    () => resolveQueryError(queryResult.error),
    [queryResult.error]
  );

  // Clear markers when switching tabs
  useEffect(() => {
    clearEditorMarkers();
  }, [activeTabId, clearEditorMarkers]);

  const rows = useMemo(() => queryResult.data?.rows ?? [], [queryResult.data?.rows]);
  const columns = useMemo(() => queryResult.data?.columns ?? [], [queryResult.data?.columns]);

  const customAttributes = useMemo(() => extractCustomAttributes(rows), [rows]);
  useEffect(() => {
    customAttrsRef.current = customAttributes;
  }, [customAttributes]);

  // Debounced client-side WASM validation (200ms)
  useEffect(() => {
    let cancelled = false;
    if (!activeQuery.trim()) return;

    const timer = window.setTimeout(() => {
      void validateLqlWithWasm(activeQuery).then((result) => {
        if (cancelled) return;
        setWasmDiagnostics(result ?? []);
      });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeQuery]);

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
      const current = prev.query === submittedQuery ? prev.events : [];
      const exists = current.some((e) => getStableRowKey(e) === rowKey);
      if (exists) {
        return {
          query: submittedQuery,
          events: current.filter((e) => getStableRowKey(e) !== rowKey),
        };
      }
      if (current.length >= 2) {
        return {
          query: submittedQuery,
          events: [current[1], event],
        };
      }
      return {
        query: submittedQuery,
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
    activeQuery.trim() === submittedQuery ? activeQuery : submittedQuery;
  const diagnosticsByteDelta =
    activeQuery.trim() === submittedQuery
      ? computeLeadingTrimByteOffset(activeQuery, submittedQuery)
      : 0;

  const serverDiagnostics = useMemo(() => {
    if (markersClearedByEdit || queryResult.isFetching || !queryResult.isError) return [];
    if (!queryErrorDisplay?.diagnostics?.length) return [];
    if (submittedQuery.trim() !== activeQuery.trim()) return [];
    return queryErrorDisplay.diagnostics;
  }, [
    markersClearedByEdit,
    queryResult.isFetching,
    queryResult.isError,
    queryErrorDisplay,
    submittedQuery,
    activeQuery,
  ]);

  const mergedDiagnostics = useMemo(
    () =>
      mergeDiagnostics(
        activeQuery.trim() ? wasmDiagnostics : [],
        serverDiagnostics,
        diagnosticsByteDelta
      ),
    [activeQuery, wasmDiagnostics, serverDiagnostics, diagnosticsByteDelta]
  );

  const resolvedDiagnostics = useMemo(
    () => resolveDiagnostics(activeQuery, mergedDiagnostics),
    [activeQuery, mergedDiagnostics]
  );

  // Sync merged client + server diagnostics into Monaco model markers
  useEffect(() => {
    if (!editorReady || isVisualMode) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!monaco || !model) return;

    const markers = diagnosticsToMonacoMarkers(activeQuery, mergedDiagnostics, monaco);
    monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, markers);

    return () => {
      if (typeof model.isDisposed !== "function" || !model.isDisposed()) {
        monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
      }
    };
  }, [editorReady, isVisualMode, activeQuery, mergedDiagnostics]);

  const safeDiagnosticIndex =
    resolvedDiagnostics.length > 0
      ? activeDiagnosticIndex % resolvedDiagnostics.length
      : 0;
  const primaryDiagnostic = resolvedDiagnostics[safeDiagnosticIndex] ?? null;
  const errorCount = resolvedDiagnostics.filter((d) => d.severity === "error").length;
  const warningCount = resolvedDiagnostics.filter((d) => d.severity === "warning").length;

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

  const handleJumpToDiagnostic = useCallback(
    (target: ResolvedLqlDiagnostic) => {
      handleJumpToRange(target.range);
      if (resolvedDiagnostics.length > 1) {
        setActiveDiagnosticIndex((prev) => (prev + 1) % resolvedDiagnostics.length);
      }
    },
    [handleJumpToRange, resolvedDiagnostics.length]
  );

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
            {tabs.map((t) => (
              <div
                key={t.id}
                role="presentation"
                className={`flex items-center rounded-t-md border border-b-0 transition-colors shrink-0 ${
                  t.id === activeTabId
                    ? "bg-card text-foreground border-border shadow-sm"
                    : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted/70"
                }`}
              >
                <TabsTrigger
                  value={t.id}
                  className="gap-2 px-3 py-1.5 text-xs font-medium rounded-none rounded-tl-md border-0 shadow-none bg-transparent hover:bg-transparent text-inherit"
                >
                  <Terminal className="h-3 w-3 text-primary" aria-hidden="true" />
                  <span>{t.title}</span>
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
            ))}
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
              setIsVisualMode((prev) => {
                const next = !prev;
                if (next) setEditorReady(false);
                return next;
              });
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
              void queryResult.refetch();
            }}
            isRefreshing={queryResult.isFetching}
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
          initialQuery={activeQuery}
          onApply={(lql) => {
            setIsVisualMode(false);
            applyAndExecuteQuery(lql);
          }}
          onCancel={() => setIsVisualMode(false)}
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
              options={{ fixedOverflowWidgets: true }}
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
                      disabled={queryResult.isLoading}
                      size="sm"
                      className="h-8 gap-1.5 bg-primary text-primary-foreground font-semibold shrink-0"
                    >
                      {queryResult.isLoading ? (
                        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                      )}
                      {queryResult.isLoading ? "Running..." : "Run LQL"}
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

                  <div className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                    {primaryDiagnostic && (
                      <button
                        type="button"
                        onClick={() => handleJumpToDiagnostic(primaryDiagnostic)}
                        title={primaryDiagnostic.formattedMessage}
                        data-testid="lql-diagnostic-summary"
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                          errorCount > 0
                            ? "bg-status-error-surface border-status-error-border text-status-error hover:opacity-90"
                            : "bg-status-warning-surface border-status-warning-border text-status-warning hover:opacity-90"
                        }`}
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {errorCount > 0
                            ? `${errorCount} ${errorCount === 1 ? "error" : "errors"}`
                            : `${warningCount || resolvedDiagnostics.length} ${(warningCount || resolvedDiagnostics.length) === 1 ? "warning" : "warnings"}`}
                          {" · "}
                          Ln {primaryDiagnostic.range.startLineNumber}, Col {primaryDiagnostic.range.startColumn}
                        </span>
                      </button>
                    )}
                    <LiveStatus
                      busy={queryResult.isLoading}
                      className="flex items-center gap-3 text-xs text-muted-foreground shrink-0"
                    >
                      {queryResult.isLoading && (
                        <span className="sr-only">Running LQL query...</span>
                      )}
                      {queryResult.data?.duration_ms !== undefined && (
                        <div className="flex items-center gap-1 font-mono">
                          <Zap aria-hidden="true" className="h-3.5 w-3.5 text-status-warning" />
                          <span>{queryResult.data.duration_ms}ms</span>
                        </div>
                      )}
                      <span className="font-mono">{rows.length} rows</span>
                    </LiveStatus>
                  </div>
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
          onJumpToRange={isVisualMode ? undefined : handleJumpToRange}
        />
      )}

      {/* Results Workspace: Facet Sidebar + Visualizations + Docked Inspector */}
      <div className="flex-1 flex gap-3 min-h-0 overflow-hidden min-w-0">
        {/* Desktop Facet Discovery Sidebar */}
        <div className="hidden lg:flex shrink-0 h-full">
          <FacetSidebar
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
                          if (!isDisabled) setActiveView(key);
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
        onClearDiff={() => setDiffState({ query: submittedQuery, events: [] })}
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
