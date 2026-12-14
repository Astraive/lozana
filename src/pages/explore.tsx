import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections, checkLqlQuery, type LqlDiagnostic } from "@/lib/api/events";
import { ApiError, isAbortError } from "@/lib/api/errors";
import { shouldSyncUrlQuery, resolveQueryError, isLatestRequest, type QueryErrorDisplay } from "@/lib/page-logic";
import { useQueryEvents } from "@/lib/hooks";
import { useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import { initializeLqlMonaco } from "@/lib/lql/setup";
import {
  LQL_MARKER_OWNER,
  computeLeadingTrimByteOffset,
  diagnosticsToMonacoMarkers,
  type LqlMonacoRange,
} from "@/lib/lql/diagnostics";
import { resolveMetricValue } from "@/lib/timeseries-data";
import {
  buildLqlWhere,
  insertLqlWhereStage,
  applyLqlGroupByStage,
  extractLqlQueryChips,
  removeLqlStageAt,
  clearLqlFilterAndGroupStages,
  applyTimeRangeToLql,
} from "@/lib/lql/query-contract";
import { DiagnosticsPanel } from "@/components/lql/DiagnosticsPanel";
import { LqlEditor } from "@/components/lql/LqlEditor";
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
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import { FacetSidebar } from "@/components/explorer/FacetSidebar";
import { EventDataGrid, getStableRowKey } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  RefreshCw,
  Filter,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";
import { getEventError, getServiceName } from "@/lib/events/normalize";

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
  const [activeView, setActiveView] = useState<"table" | "timeseries" | "bar" | "pie" | "json">("table");

  // Drawers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<LozaEvent | Record<string, unknown> | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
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
  const [editorReady, setEditorReady] = useState(false);
  const [markersClearedByEdit, setMarkersClearedByEdit] = useState(false);

  // Live dry-run validation state
  const [liveCheckState, setLiveCheckState] = useState<{
    query: string;
    status: "idle" | "checking" | "valid" | "error" | "busy";
    diagnostics: LqlDiagnostic[];
  }>({
    query: "",
    status: "idle",
    diagnostics: [],
  });
  const liveCheckRequestIdRef = useRef(0);
  const liveCheckAbortRef = useRef<AbortController | null>(null);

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

  // Debounced live dry-run validation via POST /lql/check
  useEffect(() => {
    // Always abort any in-flight check immediately on query/tab/connection change.
    liveCheckAbortRef.current?.abort();
    liveCheckAbortRef.current = null;
    const requestId = ++liveCheckRequestIdRef.current;

    if (!activeQuery.trim()) {
      return;
    }

    const timer = globalThis.setTimeout(() => {
      const controller = new AbortController();
      liveCheckAbortRef.current = controller;

      void checkLqlQuery(activeQuery, {
        connection: activeDatabaseConnection || undefined,
        signal: controller.signal,
      })
        .then((result) => {
          if (!isLatestRequest(requestId, liveCheckRequestIdRef.current) || controller.signal.aborted) {
            return;
          }
          setLiveCheckState({
            query: activeQuery,
            diagnostics: result.diagnostics,
            status: result.ok && result.diagnostics.length === 0 ? "valid" : "error",
          });
        })
        .catch((error: unknown) => {
          if (!isLatestRequest(requestId, liveCheckRequestIdRef.current) || controller.signal.aborted) {
            return;
          }
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (error instanceof ApiError && error.status === 503) {
            // Keep last valid editor state when the single stdio compiler slot is busy.
            const status = error.body.includes("lql_compiler_busy") ? "busy" : "idle";
            setLiveCheckState((prev) => ({
              query: activeQuery,
              diagnostics: prev.diagnostics,
              status,
            }));
            return;
          }
          // Never fabricate client-side diagnostics on transport errors.
          setLiveCheckState({
            query: activeQuery,
            diagnostics: [],
            status: "idle",
          });
        });
    }, 300);

    return () => {
      globalThis.clearTimeout(timer);
      liveCheckAbortRef.current?.abort();
      liveCheckAbortRef.current = null;
    };
  }, [activeQuery, activeTabId, activeDatabaseConnection]);

  // Format query handler (triggers Monaco DocumentFormattingEditProvider)
  const handleFormat = useCallback(() => {
    void editorRef.current?.getAction("editor.action.formatDocument")?.run();
  }, []);

  // Monaco Editor Mount
  const handleEditorDidMount = useCallback(
    (editor: MonacoType.editor.IStandaloneCodeEditor, monaco: typeof MonacoType) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      initializeLqlMonaco(
        monaco,
        () => useQueryStore.getState().cachedAttributes
      );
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

  const rows = queryResult.data?.rows ?? [];
  const columns = queryResult.data?.columns ?? [];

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
      let filterClause: string;
      try {
        filterClause = buildLqlWhere(field, operator, value);
      } catch (error) {
        toast.error(`Cannot add filter: ${error instanceof Error ? error.message : "invalid field"}`);
        return;
      }
      const newQuery = insertLqlWhereStage(getActiveQuery(), filterClause);
      applyAndExecuteQuery(newQuery);
      toast.success(`Filter added: ${filterClause}`);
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

  // Convert row data to chart-friendly format for time series
  const timeSeriesData = rows.map((r) => ({
    timestamp: String(r.bin || r.bin_timestamp || r.timestamp || ""),
    value: resolveMetricValue(r),
    service: getServiceName(r.service, "events"),
  }));

  const barData = rows.slice(0, 20).map((r) => ({
    name: String(
      getServiceName(r.service) ||
        r.route ||
        r.status_code ||
        getEventError(r)?.type ||
        "Item"
    ),
    value: Number(r.event_count || r.count_ || r.count || r.duration_ms || 0),
  }));

  const pieData = rows.slice(0, 10).map((r) => ({
    name: String(getServiceName(r.service) || r.level || r.status_code || r.outcome || "Category"),
    value: Number(r.event_count || r.count_ || r.count || 1),
  }));

  const hasActiveQuery = activeQuery.trim().length > 0;
  const liveStateMatchesQuery = hasActiveQuery && liveCheckState.query === activeQuery;
  const liveCheckStatus = !hasActiveQuery
    ? "idle"
    : liveStateMatchesQuery
      ? liveCheckState.status
      : "checking";
  const liveDiagnostics = liveStateMatchesQuery ? liveCheckState.diagnostics : [];

  const executionDiagnostics =
    !markersClearedByEdit &&
    !queryResult.isFetching &&
    queryResult.isError &&
    queryErrorDisplay?.diagnostics &&
    activeQuery.trim() === submittedQuery.trim()
      ? queryErrorDisplay.diagnostics
      : [];

  const usingLiveDiagnostics = liveDiagnostics.length > 0;
  const effectiveDiagnostics = usingLiveDiagnostics ? liveDiagnostics : executionDiagnostics;

  const diagnosticsSourceQuery = usingLiveDiagnostics
    ? activeQuery
    : activeQuery.trim() === submittedQuery
      ? activeQuery
      : submittedQuery;
  const diagnosticsByteDelta = usingLiveDiagnostics
    ? 0
    : activeQuery.trim() === submittedQuery
      ? computeLeadingTrimByteOffset(activeQuery, submittedQuery)
      : 0;

  const panelErrorDisplay: QueryErrorDisplay | null = usingLiveDiagnostics
    ? {
        title: "LQL Diagnostic Errors",
        messages: liveDiagnostics.map((d) => d.message),
        diagnostics: liveDiagnostics,
      }
    : queryErrorDisplay;

  // Apply inline Monaco markers whenever live or execution diagnostics change.
  useEffect(() => {
    if (!editorReady) return;
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;

    if (effectiveDiagnostics.length === 0) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
      return;
    }

    const modelValue = model.getValue();
    const byteDelta = usingLiveDiagnostics
      ? 0
      : computeLeadingTrimByteOffset(modelValue, submittedQuery);
    const markers = diagnosticsToMonacoMarkers(
      modelValue,
      effectiveDiagnostics,
      monaco.MarkerSeverity,
      byteDelta
    );
    monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, markers);
  }, [
    editorReady,
    activeQuery,
    effectiveDiagnostics,
    usingLiveDiagnostics,
    submittedQuery,
  ]);

  return (
    <>
      <h1 className="sr-only">Explore</h1>
      <Tabs
        value={activeTabId}
        onValueChange={setActiveTabId}
        className="flex flex-col min-h-[calc(100vh-4rem)] lg:h-[calc(100vh-4rem)] space-y-3 min-w-0"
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

          <Button
            variant="outline"
            size="sm"
            onClick={() => setSaveDialogOpen(true)}
            className="h-7 text-xs gap-1.5"
          >
            <Bookmark className="h-3.5 w-3.5 text-primary" />
            Save Query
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
          <CardContent className="p-3 space-y-2">
            <div className="h-28 rounded-md overflow-hidden border border-border/80 bg-editor-surface">
              <LqlEditor
                value={activeQuery}
                onChange={(val) => {
                  updateActiveTabQuery(val);
                  setMarkersClearedByEdit(true);
                  clearEditorMarkers();
                }}
                onExecute={handleExecute}
                onMount={handleEditorDidMount}
              />
            </div>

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
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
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
              </div>

              <div className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                {effectiveDiagnostics.length > 0 ? (
                  <div
                    data-testid="live-check-status"
                    className="flex items-center gap-1.5 text-red-400 font-medium"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                    <span>
                      Live check: {effectiveDiagnostics.length}{" "}
                      {effectiveDiagnostics.length === 1 ? "error" : "errors"}
                    </span>
                  </div>
                ) : liveCheckStatus === "checking" ? (
                  <div
                    data-testid="live-check-status"
                    className="flex items-center gap-1.5 text-muted-foreground"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                    <span>Live check: checking…</span>
                  </div>
                ) : liveCheckStatus === "valid" ? (
                  <div
                    data-testid="live-check-status"
                    className="flex items-center gap-1.5 text-emerald-400"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>Live check: valid</span>
                  </div>
                ) : liveCheckStatus === "busy" ? (
                  <div
                    data-testid="live-check-status"
                    className="flex items-center gap-1.5 text-amber-400"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    <span>Live check: busy</span>
                  </div>
                ) : null}

                {(effectiveDiagnostics.length > 0 || liveCheckStatus !== "idle") && (
                  <span className="text-border">|</span>
                )}
                {queryResult.data?.duration_ms !== undefined && (
                  <div className="flex items-center gap-1 font-mono">
                    <Zap className="h-3.5 w-3.5 text-warning" />
                    <span>{queryResult.data.duration_ms}ms</span>
                  </div>
                )}
                <span className="font-mono">{rows.length} rows</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Diagnostics / Error Panel (live check diagnostics, execution diagnostics, and generic/network failures) */}
      {panelErrorDisplay && (
        <DiagnosticsPanel
          errorDisplay={panelErrorDisplay}
          sourceQuery={diagnosticsSourceQuery}
          byteOffsetDelta={diagnosticsByteDelta}
          onJumpToRange={isVisualMode ? undefined : handleJumpToDiagnostic}
        />
      )}

      {/* Results Workspace: Facet Sidebar + Visualizations */}
      <div className="flex-1 flex gap-3 overflow-hidden min-w-0">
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
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-200 hover:border-amber-400"
                        : "bg-primary/15 border-primary/40 text-foreground dark:text-violet-200 hover:border-primary/80"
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

              <div className="flex items-center gap-1 bg-muted p-0.5 rounded-md overflow-x-auto max-w-full">
                {[
                  { key: "table" as const, label: "Table", icon: TableIcon },
                  { key: "timeseries" as const, label: "Time Series", icon: LineChart },
                  { key: "bar" as const, label: "Bar", icon: BarChart2 },
                  { key: "pie" as const, label: "Pie", icon: PieIcon },
                  { key: "json" as const, label: "JSON", icon: FileJson },
                ].map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    onClick={() => setActiveView(key)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded font-medium transition-colors shrink-0 whitespace-nowrap ${
                      activeView === key
                        ? "bg-background shadow text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{label}</span>
                  </button>
                ))}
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

          {/* View Content Area */}
          <div className="flex-1 overflow-auto p-2 min-w-0">
            {activeView === "table" && (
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

            {activeView === "timeseries" && (
              <div className="h-full min-h-[350px] p-4 flex flex-col">
                <div className="flex-1">
                  <TimeSeriesChart
                    data={timeSeriesData}
                    xField="timestamp"
                    yField="value"
                    height={320}
                    title="Time Series Chart"
                    titleAs="h2"
                    enableTableToggle
                  />
                </div>
              </div>
            )}

            {activeView === "bar" && (
              <div className="h-full min-h-[350px] p-4 flex flex-col">
                <div className="flex-1">
                  <BarChart
                    data={barData}
                    xField="name"
                    yField="value"
                    height={320}
                    title="Bar Aggregation Chart"
                    titleAs="h2"
                    enableTableToggle
                  />
                </div>
              </div>
            )}

            {activeView === "pie" && (
              <div className="h-full min-h-[350px] p-4 flex flex-col">
                <div className="flex-1">
                  <PieChart
                    data={pieData}
                    height={320}
                    title="Distribution Pie Chart"
                    titleAs="h2"
                    enableTableToggle
                  />
                </div>
              </div>
            )}

            {activeView === "json" && (
              <pre className="p-4 rounded-lg bg-muted/40 font-mono text-xs text-foreground overflow-auto h-full leading-relaxed border border-border">
                {JSON.stringify(rows, null, 2)}
              </pre>
            )}
          </div>
        </div>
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

      <EventDetailDrawer
        event={selectedEvent}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onViewTrace={(traceId) => navigate(`/traces?trace_id=${encodeURIComponent(traceId)}`)}
        onReconstructCortex={(id) => navigate(`/incidents?incident_id=${encodeURIComponent(id)}`)}
        onAddToDiff={handleToggleDiff}
        onAddFilter={handleAddFilterFromFacet}
        onGroupBy={handleGroupByFromFacet}
      />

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
