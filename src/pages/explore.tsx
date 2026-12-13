import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import Editor, { type OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { listDatabaseConnections } from "@/lib/api/events";
import { shouldSyncUrlQuery, resolveQueryError } from "@/lib/page-logic";
import {
  useQueryStore,
  EMPTY_TAB_EXECUTION,
} from "@/stores/query.store";
import {
  useSavedQueriesStore,
  type ExploreViewMode,
} from "@/stores/saved-queries.store";
import { useAppStore } from "@/stores/app.store";
import { registerLqlLanguage, LQL_LANGUAGE_ID } from "@/lib/lql/monaco-lql";
import {
  registerLqlCompletionProvider,
  extractCustomAttributes,
} from "@/lib/lql/completion-provider";
import { resolveMetricValue } from "@/lib/timeseries-data";
import {
  buildLqlWhere,
  insertLqlWhereStage,
  applyLqlGroupByStage,
  extractLqlQueryChips,
  removeLqlStageAt,
  clearLqlFilterAndGroupStages,
} from "@/lib/lql/query-contract";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";
import { QueryHistoryDrawer } from "@/components/lql/QueryHistoryDrawer";
import { FacetSidebar } from "@/components/explorer/FacetSidebar";
import { EventDataGrid, getStableRowKey } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  AlertTriangle,
  RefreshCw,
  Bookmark,
} from "lucide-react";
import { toast } from "sonner";
import type { LozaEvent } from "@/types/event";

const VIEW_MODE_LABELS: Record<ExploreViewMode, string> = {
  table: "Table",
  timeseries: "Time Series",
  bar: "Bar",
  pie: "Pie",
  json: "JSON",
};

export default function ExplorePage() {
  const [searchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";

  // Do not key the workspace on urlQuery: executing a query rewrites the URL,
  // which would remount the workspace and reset view state and Monaco on every run.
  return <ExploreWorkspace urlQuery={urlQuery} />;
}

function ExploreWorkspace({ urlQuery }: { urlQuery: string }) {
  const [, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, activeDatabaseConnection, setActiveDatabaseConnection } = useAppStore();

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

  const addSavedQuery = useSavedQueriesStore((s) => s.addSavedQuery);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const resolvedTabId = activeTab?.id ?? activeTabId;
  const activeQuery = activeTab?.query ?? getActiveQuery();
  const activeView: ExploreViewMode = activeTab?.activeView ?? "table";
  const isVisualMode = Boolean(activeTab?.isVisualMode);
  const currentExecution = tabExecution[resolvedTabId] ?? EMPTY_TAB_EXECUTION;

  // Drawers, Popovers & Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [savePopoverOpen, setSavePopoverOpen] = useState(false);
  const [saveQueryTitle, setSaveQueryTitle] = useState("");
  const [saveQueryViewMode, setSaveQueryViewMode] = useState<ExploreViewMode>("table");
  const [selectedEvent, setSelectedEvent] = useState<LozaEvent | Record<string, unknown> | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const diffScopeKey = `${resolvedTabId}:${currentExecution.submittedQuery}`;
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
  const savePopoverRef = useRef<HTMLDivElement | null>(null);
  const saveNameInputRef = useRef<HTMLInputElement | null>(null);
  const lastSyncedUrlQueryRef = useRef<string | null>(null);

  const [databaseConnections, setDatabaseConnections] = useState<{ name: string; backend: string }[]>([]);
  useEffect(() => {
    listDatabaseConnections().then(setDatabaseConnections).catch(() => setDatabaseConnections([]));
  }, []);

  const rows = useMemo(
    () => currentExecution.data?.rows ?? [],
    [currentExecution.data]
  );
  const columns = currentExecution.data?.columns ?? [];
  const isRunning = currentExecution.status === "running";

  // Extract valid dynamic attrs.* keys from the active tab's loaded events
  const customAttributes = useMemo(() => extractCustomAttributes(rows), [rows]);
  const customAttributesRef = useRef<string[]>(customAttributes);
  useEffect(() => {
    customAttributesRef.current = customAttributes;
  }, [customAttributes]);

  // Execute query handler — always forces a fresh /lql/query request for the active tab
  const handleExecute = useCallback(
    (queryOverride?: string) => {
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const current = (queryOverride ?? store.getActiveQuery()).trim();
      if (!current) {
        void store.executeTabQuery(tabId, "", activeDatabaseConnection || undefined);
        return;
      }
      lastSyncedUrlQueryRef.current = current;
      setSearchParams({ q: current });
      void store.executeTabQuery(tabId, current, activeDatabaseConnection || undefined);
    },
    [activeDatabaseConnection, setSearchParams]
  );

  const handleExecuteRef = useRef(handleExecute);
  useEffect(() => {
    handleExecuteRef.current = handleExecute;
  }, [handleExecute]);

  // Open Save Query popover pre-filled with active tab's title, query, and view mode
  const openSavePopover = useCallback(() => {
    const store = useQueryStore.getState();
    const tab = store.tabs.find((t) => t.id === store.activeTabId) ?? store.tabs[0];
    setSaveQueryTitle(tab?.title || "Untitled Query");
    setSaveQueryViewMode(tab?.activeView ?? "table");
    setSavePopoverOpen(true);
  }, []);

  const openSavePopoverRef = useRef(openSavePopover);
  useEffect(() => {
    openSavePopoverRef.current = openSavePopover;
  }, [openSavePopover]);

  // Focus the name input when the Save Query popover opens
  useEffect(() => {
    if (savePopoverOpen) {
      const timer = window.setTimeout(() => {
        saveNameInputRef.current?.focus();
        saveNameInputRef.current?.select();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [savePopoverOpen]);

  // Close Save Query popover on outside click or Escape
  useEffect(() => {
    if (!savePopoverOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (savePopoverRef.current && !savePopoverRef.current.contains(event.target as Node)) {
        setSavePopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSavePopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [savePopoverOpen]);

  // Global Ctrl+S / Cmd+S shortcut to open Save Query popover
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        openSavePopoverRef.current();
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
    const navState = location.state as { runTabId?: string } | null;
    if (navState?.runTabId && navState.runTabId !== handledRunTabIdRef.current) {
      handledRunTabIdRef.current = navState.runTabId;
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const targetTab = store.tabs.find((t) => t.id === navState.runTabId);
      if (targetTab) {
        store.setActiveTabId(targetTab.id);
        void store.executeTabQuery(
          targetTab.id,
          targetTab.query,
          activeDatabaseConnection || undefined
        );
      }
      return;
    }

    if (shouldSyncUrlQuery(urlQuery, lastSyncedUrlQueryRef.current)) {
      lastSyncedUrlQueryRef.current = urlQuery;
      hasAutoRunInitialRef.current = true;
      updateActiveTabQuery(urlQuery);
      const store = useQueryStore.getState();
      void store.executeTabQuery(
        store.activeTabId,
        urlQuery,
        activeDatabaseConnection || undefined
      );
      return;
    }

    if (!hasAutoRunInitialRef.current) {
      hasAutoRunInitialRef.current = true;
      const store = useQueryStore.getState();
      const tabId = store.activeTabId;
      const exec = store.getTabExecution(tabId);
      const initial = store.getActiveQuery().trim();
      if (exec.status === "idle" && initial) {
        void store.executeTabQuery(tabId, initial, activeDatabaseConnection || undefined);
      }
    }
  }, [urlQuery, location.state, updateActiveTabQuery, activeDatabaseConnection]);

  const handleSaveToLibrary = () => {
    const trimmedTitle = saveQueryTitle.trim();
    const trimmedQuery = activeQuery.trim();
    if (!trimmedTitle || !trimmedQuery) return;
    addSavedQuery({
      title: trimmedTitle,
      query: trimmedQuery,
      viewMode: saveQueryViewMode,
    });
    setSavePopoverOpen(false);
    toast.success(`Saved "${trimmedTitle}" to Queries library`);
  };

  // Format query handler (triggers Monaco DocumentFormattingEditProvider)
  const handleFormat = useCallback(() => {
    void editorRef.current?.getAction("editor.action.formatDocument")?.run();
  }, []);

  // Monaco Editor Mount
  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    registerLqlLanguage(monaco);
    registerLqlCompletionProvider(monaco, () => customAttributesRef.current);

    // Keyboard shortcut: Ctrl+Enter or Cmd+Enter to execute
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      handleExecuteRef.current();
    });

    // Keyboard shortcut: Ctrl+S or Cmd+S to save query
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      openSavePopoverRef.current();
    });
  };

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

  // Convert row data to chart-friendly format for time series
  const timeSeriesData = rows.map((r) => ({
    timestamp: String(r.bin || r.bin_timestamp || r.timestamp || ""),
    value: resolveMetricValue(r),
    service: String(r.service || "events"),
  }));

  const barData = rows.slice(0, 20).map((r) => ({
    name: String(r.service || r.route || r.status_code || r.error_type || "Item"),
    value: Number(r.event_count || r.count_ || r.count || r.duration_ms || 0),
  }));

  const pieData = rows.slice(0, 10).map((r) => ({
    name: String(r.service || r.level || r.status_code || r.outcome || "Category"),
    value: Number(r.event_count || r.count_ || r.count || 1),
  }));

  const queryErrorDisplay = resolveQueryError(currentExecution.error);

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] space-y-3">
      {/* Top Header & Tab Bar */}
      <div className="flex items-center justify-between border-b border-border pb-2 px-1">
        <div className="flex items-center gap-1.5 overflow-x-auto flex-1 mr-4" role="tablist">
          {tabs.map((t) => {
            const isActive = t.id === resolvedTabId;
            const exec = tabExecution[t.id];
            const tabRowCount = exec?.data?.rows.length;
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTabId(t.id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer border transition-colors shrink-0 ${
                  isActive
                    ? "bg-card text-foreground border-primary/50 shadow-sm"
                    : "bg-muted/40 text-muted-foreground border-border/50 hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                <Terminal className={`h-3 w-3 ${isActive ? "text-primary" : "text-muted-foreground"}`} />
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
                {t.isPinned && <Pin className="h-2.5 w-2.5 text-primary" />}
                {tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Close ${t.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                    className="text-muted-foreground hover:text-destructive p-0.5 rounded"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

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

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setTabVisualMode(resolvedTabId, !isVisualMode)}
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

          {/* Save Query button + anchored popover */}
          <div className="relative" ref={savePopoverRef}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (savePopoverOpen) {
                  setSavePopoverOpen(false);
                } else {
                  openSavePopover();
                }
              }}
              aria-expanded={savePopoverOpen}
              aria-haspopup="dialog"
              className="h-7 text-xs gap-1.5 border-primary/50 text-violet-300 hover:border-primary hover:bg-primary/15 hover:text-violet-200"
            >
              <Bookmark className="h-3.5 w-3.5 text-violet-400" />
              Save Query
            </Button>

            {savePopoverOpen && (
              <div
                role="dialog"
                aria-label="Save Query"
                className="absolute right-0 top-full mt-2 w-72 rounded-lg bg-card border border-border shadow-2xl p-3.5 z-50"
              >
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSaveToLibrary();
                  }}
                >
                  <div>
                    <label
                      htmlFor="explore-save-query-name"
                      className="block text-[11px] font-medium text-muted-foreground mb-1"
                    >
                      Query Name
                    </label>
                    <Input
                      ref={saveNameInputRef}
                      id="explore-save-query-name"
                      type="text"
                      value={saveQueryTitle}
                      onChange={(e) => setSaveQueryTitle(e.target.value)}
                      placeholder="e.g. Enterprise Checkout Errors"
                      className="h-8 text-xs bg-background border-border"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label
                      htmlFor="explore-save-query-view"
                      className="font-medium text-muted-foreground"
                    >
                      View Mode
                    </label>
                    <select
                      id="explore-save-query-view"
                      value={saveQueryViewMode}
                      onChange={(e) =>
                        setSaveQueryViewMode(e.target.value as ExploreViewMode)
                      }
                      className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                    >
                      {(Object.keys(VIEW_MODE_LABELS) as ExploreViewMode[]).map((mode) => (
                        <option key={mode} value={mode}>
                          {VIEW_MODE_LABELS[mode]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rounded bg-background/80 border border-border/70 px-2 py-1.5">
                    <code className="block text-[11px] font-mono text-muted-foreground truncate">
                      {activeQuery.trim() || "(empty query)"}
                    </code>
                  </div>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={!saveQueryTitle.trim() || !activeQuery.trim()}
                    className="w-full h-8 text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    Save to Library
                  </Button>

                  <p className="text-[11px] text-muted-foreground leading-snug">
                    Saved to Queries library (does not modify dashboards)
                  </p>
                </form>
              </div>
            )}
          </div>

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
        </div>
      </div>

      {/* Query Input Section (Monaco or Visual Builder) */}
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
          <CardContent className="p-3 space-y-2">
            <div className="h-28 rounded-md overflow-hidden border border-border/80">
              <Editor
                height="100%"
                language={LQL_LANGUAGE_ID}
                theme={theme === "light" ? "lozana-light" : "lozana-dark"}
                value={activeQuery}
                onChange={(val) => updateActiveTabQuery(val || "")}
                onMount={handleEditorDidMount}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  lineNumbers: "on",
                  lineNumbersMinChars: 3,
                  scrollBeyondLastLine: false,
                  wordWrap: "on",
                  automaticLayout: true,
                  padding: { top: 6, bottom: 6 },
                  suggestOnTriggerCharacters: true,
                }}
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <select
                aria-label="Database connection"
                value={activeDatabaseConnection}
                onChange={(event) => setActiveDatabaseConnection(event.target.value)}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="">Primary connection</option>
                {databaseConnections.map((connection) => (
                  <option key={connection.name} value={connection.name}>
                    {connection.name} ({connection.backend})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-3">
                <Button
                  onClick={() => handleExecute()}
                  disabled={isRunning}
                  size="sm"
                  className="h-8 gap-1.5 bg-primary text-primary-foreground font-semibold"
                >
                  {isRunning ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  {isRunning ? "Running..." : "Run LQL"}
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleFormat}
                  title="Format LQL (Shift+Alt+F)"
                  className="h-8 gap-1.5 text-xs"
                >
                  <AlignLeft className="h-3.5 w-3.5" />
                  Format
                </Button>

                <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <kbd className="px-1.5 py-0.5 rounded border border-border bg-muted/60 text-[10px] font-mono">
                    Ctrl
                  </kbd>
                  <span>+</span>
                  <kbd className="px-1.5 py-0.5 rounded border border-border bg-muted/60 text-[10px] font-mono">
                    Enter
                  </kbd>
                </span>
              </div>

              <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
                {currentExecution.data?.duration_ms !== undefined && (
                  <div className="flex items-center gap-1 font-mono text-emerald-400">
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                    <span>{currentExecution.data.duration_ms}ms</span>
                  </div>
                )}
                <span className="font-mono text-foreground">{rows.length} rows</span>
                {currentExecution.lastExecutedAt !== null && !isRunning && (
                  <span className="text-[11px] text-muted-foreground hidden sm:inline">
                    • Updated
                  </span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Diagnostics / Error Banner (LQL diagnostics and generic/network failures) */}
      {queryErrorDisplay && (
        <div role="alert" className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs space-y-1">
          <div className="flex items-center gap-1.5 text-red-400 font-semibold">
            <AlertTriangle className="h-4 w-4" />
            <span>{queryErrorDisplay.title}</span>
          </div>
          {queryErrorDisplay.messages.map((message, i) => (
            <p key={i} className="font-mono text-red-300 pl-5">
              • {message}
            </p>
          ))}
        </div>
      )}

      {/* Results Workspace: Facet Sidebar + Visualizations */}
      <div className="flex-1 flex gap-3 overflow-hidden">
        {/* Facet Discovery Sidebar */}
        <FacetSidebar
          key={resolvedTabId}
          events={rows}
          onAddFilter={handleAddFilterFromFacet}
          onGroupBy={handleGroupByFromFacet}
          pinnedFacets={pinnedFacets}
          onTogglePinFacet={togglePinFacet}
        />

        {/* Center Results Container */}
        <div className="flex-1 flex flex-col overflow-hidden bg-card border border-border rounded-lg shadow-sm">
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
          <div className="flex items-center justify-between p-2 border-b border-border bg-card/60 flex-shrink-0">
            {/* View switcher */}
            <div className="flex items-center gap-1 bg-muted p-0.5 rounded-md">
              {[
                { key: "table" as const, label: "Table", icon: TableIcon },
                { key: "timeseries" as const, label: "Time Series", icon: LineChart },
                { key: "bar" as const, label: "Bar", icon: BarChart2 },
                { key: "pie" as const, label: "Pie", icon: PieIcon },
                { key: "json" as const, label: "JSON", icon: FileJson },
              ].map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTabActiveView(resolvedTabId, key)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded font-medium transition-colors ${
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

            {/* Export & Actions */}
            <div className="flex items-center gap-1.5">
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
          <div className="flex-1 overflow-auto p-2">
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

      {/* Drawers and Modals */}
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
        onClearDiff={() => setDiffState({ query: diffScopeKey, events: [] })}
      />
    </div>
  );
}
