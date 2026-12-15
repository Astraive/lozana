import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections } from "@/lib/api/events";
import { isAbortError } from "@/lib/api/errors";
import { shouldSyncUrlQuery, resolveQueryError } from "@/lib/page-logic";
import { useQueryEvents } from "@/lib/hooks";
import { useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import {
  LQL_MARKER_OWNER,
  computeLeadingTrimByteOffset,
  diagnosticsToMonacoMarkers,
  type LqlMonacoRange,
} from "@/lib/lql/diagnostics";
import { resolveMetricValue } from "@/lib/timeseries-data";
import {
  applyTimeRangeToLql,
  buildLqlWhere,
  insertLqlWhereStage,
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
import { EventDataGrid, getStableRowKey } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { VirtualizedJsonView } from "@/components/explorer/VirtualizedJsonView";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent } from "@/components/ui/sheet";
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
  Filter,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";
import { getEventError, getServiceName } from "@/lib/events/normalize";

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
  const theme = useAppStore((s) => s.theme);
  const activeDatabaseConnection = useAppStore((s) => s.activeDatabaseConnection);
  const setActiveDatabaseConnection = useAppStore((s) => s.setActiveDatabaseConnection);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);

  const tabs = useQueryStore((s) => s.tabs);
  const activeTabId = useQueryStore((s) => s.activeTabId);
  const pinnedFacets = useQueryStore((s) => s.pinnedFacets);
  const addTab = useQueryStore((s) => s.addTab);
  const closeTab = useQueryStore((s) => s.closeTab);
  const setActiveTabId = useQueryStore((s) => s.setActiveTabId);
  const updateActiveTabQuery = useQueryStore((s) => s.updateActiveTabQuery);
  const togglePinFacet = useQueryStore((s) => s.togglePinFacet);
  const addHistoryEntry = useQueryStore((s) => s.addHistoryEntry);
  const cacheAttributesFromRows = useQueryStore((s) => s.cacheAttributesFromRows);

  const activeQuery = useMemo(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    return activeTab?.query || "from events | limit 100";
  }, [tabs, activeTabId]);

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

  const diffEvents = useMemo(
    () => (diffState.query === submittedQuery ? diffState.events : EMPTY_ROWS),
    [diffState, submittedQuery],
  );
  const diffModalOpen = diffModalState.query === submittedQuery && diffModalState.open;
  const setDiffModalOpen = useCallback(
    (open: boolean) => setDiffModalState({ query: submittedQuery, open }),
    [submittedQuery],
  );

  const editorHandleRef = useRef<ExploreQueryEditorHandle | null>(null);
  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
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
    (explicitQuery?: string) => {
      const raw =
        explicitQuery !== undefined
          ? explicitQuery
          : (editorHandleRef.current?.flushDraft() ?? useQueryStore.getState().getActiveQuery());
      const current = raw.trim();
      if (explicitQuery !== undefined) {
        updateActiveTabQuery(explicitQuery);
        editorHandleRef.current?.setDraft(explicitQuery);
      }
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
    [setSearchParams, updateActiveTabQuery, clearEditorMarkers, timeRange],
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

  // Monaco Editor Mount
  const handleEditorDidMount = useCallback(
    (editor: MonacoType.editor.IStandaloneCodeEditor, monaco: typeof MonacoType) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      setEditorReady(true);
    },
    [],
  );

  const handleDraftEdit = useCallback(() => {
    setMarkersClearedByEdit(true);
    clearEditorMarkers();
  }, [clearEditorMarkers]);

  const queryErrorDisplay = useMemo(
    () => resolveQueryError(queryResult.error),
    [queryResult.error],
  );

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
      queryResult.isFetching ||
      !queryResult.isError ||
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
    queryResult.isFetching,
    queryResult.isError,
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

  const rows = queryResult.data?.rows ?? EMPTY_ROWS;
  const columns = queryResult.data?.columns ?? EMPTY_COLUMNS;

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
      const baseQuery =
        editorHandleRef.current?.getDraft() ?? useQueryStore.getState().getActiveQuery();
      const newQuery = insertLqlWhereStage(baseQuery, filterClause);
      handleExecute(newQuery);
      toast.success(`Filter added: ${filterClause}`);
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
    setDiffState({ query: submittedQuery, events: [] });
  }, [submittedQuery]);

  const handleToggleDiff = useCallback(
    (event: LozaEvent | Record<string, unknown>) => {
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
    },
    [submittedQuery],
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

  // Convert row data to chart-friendly format only when the corresponding view is active
  const timeSeriesData = useMemo(() => {
    if (activeView !== "timeseries") return [];
    return rows.map((r) => ({
      timestamp: String(r.bin || r.bin_timestamp || r.timestamp || ""),
      value: resolveMetricValue(r),
      service: getServiceName(r.service, "events"),
    }));
  }, [activeView, rows]);

  const barData = useMemo(() => {
    if (activeView !== "bar") return [];
    return rows.slice(0, 20).map((r) => ({
      name: String(
        getServiceName(r.service) ||
          r.route ||
          r.status_code ||
          getEventError(r)?.type ||
          "Item",
      ),
      value: Number(r.event_count || r.count_ || r.count || r.duration_ms || 0),
    }));
  }, [activeView, rows]);

  const pieData = useMemo(() => {
    if (activeView !== "pie") return [];
    return rows.slice(0, 10).map((r) => ({
      name: String(
        getServiceName(r.service) || r.level || r.status_code || r.outcome || "Category",
      ),
      value: Number(r.event_count || r.count_ || r.count || 1),
    }));
  }, [activeView, rows]);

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
        value={activeTabId}
        onValueChange={handleSwitchTab}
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
                    onClick={() => handleCloseTab(t.id)}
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
            onClick={handleAddTab}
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
              editorHandleRef.current?.flushDraft();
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
            handleExecute(lql);
          }}
          onCancel={() => setIsVisualMode(false)}
        />
      ) : (
        <ExploreQueryEditor
          ref={editorHandleRef}
          tabId={activeTabId}
          storeQuery={activeQuery}
          theme={theme}
          activeDatabaseConnection={activeDatabaseConnection}
          databaseConnections={databaseConnections}
          onDatabaseConnectionChange={setActiveDatabaseConnection}
          onPersistDraft={updateActiveTabQuery}
          onExecute={handleExecute}
          onEditorMount={handleEditorDidMount}
          onDraftEdit={handleDraftEdit}
          isLoading={queryResult.isLoading}
          durationMs={queryResult.data?.duration_ms}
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
          <div
            className={`flex-1 ${activeView === "table" || activeView === "json" ? "overflow-hidden" : "overflow-auto"} p-2 min-w-0`}
          >
            {activeView === "table" && (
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

            {activeView === "json" && <VirtualizedJsonView rows={rows} />}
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
        onSelectSnippet={handleExecute}
      />

      <QueryHistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onSelectQuery={handleExecute}
      />

      <EventDetailDrawer
        event={selectedEvent}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onViewTrace={handleViewTrace}
        onReconstructCortex={handleReconstructCortex}
        onAddToDiff={handleToggleDiff}
        onAddFilter={handleAddFilterFromFacet}
        onGroupBy={handleGroupByFromFacet}
      />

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
      />
      </Tabs>
    </>
  );
}
