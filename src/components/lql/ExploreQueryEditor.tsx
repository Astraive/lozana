import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import type { OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { LqlCodeEditor } from "@/components/lql/LqlCodeEditor";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { LiveStatus } from "@/components/ui/live-status";
import type { ExploreResultStatus } from "@/lib/explore-state";
import { AlertTriangle, AlignLeft, Play, RefreshCw, Square, Zap } from "lucide-react";

export interface ExploreQueryEditorHandle {
  getDraft: () => string;
  flushDraft: () => string;
  setDraft: (query: string) => void;
}

export type LiveCheckStatus =
  | "idle"
  | "checking"
  | "valid"
  | "error"
  | "busy"
  | "unavailable"
  | "denied"
  | "failed";

interface ExploreQueryEditorProps {
  tabId: string;
  storeQuery: string;
  activeDatabaseConnection: string;
  databaseConnections: { name: string; backend: string }[];
  onDatabaseConnectionChange: (value: string) => void;
  onPersistDraft: (query: string) => void;
  onExecute: (query: string) => void;
  onCancel?: () => void;
  onEditorMount?: OnMount;
  onDraftEdit?: (draft: string) => void;
  getCustomAttributes?: () => string[];
  isLoading: boolean;
  isFetching?: boolean;
  status?: ExploreResultStatus;
  durationMs?: number;
  rowCount: number;
  isTruncated?: boolean;
  isCompletenessUnknown?: boolean;
  isIncomplete?: boolean;
  debounceMs?: number;
  liveCheckStatus?: LiveCheckStatus;
  liveDiagnosticCount?: number;
}

const DEFAULT_DEBOUNCE_MS = 750;

export const ExploreQueryEditor = memo(
  forwardRef<ExploreQueryEditorHandle, ExploreQueryEditorProps>(function ExploreQueryEditor(
    {
      tabId,
      storeQuery,
      activeDatabaseConnection,
      databaseConnections,
      onDatabaseConnectionChange,
      onPersistDraft,
      onExecute,
      onCancel,
      onEditorMount,
      onDraftEdit,
      getCustomAttributes,
      isLoading,
      isFetching,
      status,
      durationMs,
      rowCount,
      isTruncated,
      isCompletenessUnknown,
      isIncomplete,
      debounceMs = DEFAULT_DEBOUNCE_MS,
      liveCheckStatus = "idle",
      liveDiagnosticCount = 0,
    },
    ref,
  ) {
    const isRunning = isFetching ?? isLoading;
    const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
    const draftRef = useRef<string>(storeQuery);
    const lastPersistedRef = useRef<string>(storeQuery);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const onPersistRef = useRef(onPersistDraft);
    const onExecuteRef = useRef(onExecute);
    const onEditorMountRef = useRef(onEditorMount);
    const onDraftEditRef = useRef(onDraftEdit);
    const blurDisposableRef = useRef<MonacoType.IDisposable | null>(null);

    onPersistRef.current = onPersistDraft;
    onExecuteRef.current = onExecute;
    onEditorMountRef.current = onEditorMount;
    onDraftEditRef.current = onDraftEdit;

    const clearDebounce = useCallback(() => {
      if (debounceTimerRef.current !== undefined) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
    }, []);

    const flushDraft = useCallback(() => {
      clearDebounce();
      const current = draftRef.current;
      if (current !== lastPersistedRef.current) {
        lastPersistedRef.current = current;
        onPersistRef.current(current);
      }
      return current;
    }, [clearDebounce]);

    const setDraft = useCallback(
      (nextQuery: string) => {
        clearDebounce();
        draftRef.current = nextQuery;
        lastPersistedRef.current = nextQuery;
        const editor = editorRef.current;
        if (
          editor &&
          typeof editor.setValue === "function" &&
          (typeof editor.getValue !== "function" || editor.getValue() !== nextQuery)
        ) {
          editor.setValue(nextQuery);
        }
      },
      [clearDebounce],
    );

    useImperativeHandle(
      ref,
      () => ({
        getDraft: () => draftRef.current,
        flushDraft,
        setDraft,
      }),
      [flushDraft, setDraft],
    );

    // Sync external tab/store query changes into the local draft and Monaco editor
    useEffect(() => {
      clearDebounce();
      draftRef.current = storeQuery;
      lastPersistedRef.current = storeQuery;
      const editor = editorRef.current;
      if (
        editor &&
        typeof editor.setValue === "function" &&
        (typeof editor.getValue !== "function" || editor.getValue() !== storeQuery)
      ) {
        editor.setValue(storeQuery);
      }
    }, [tabId, storeQuery, clearDebounce]);

    // Flush unsaved draft on page unload and unmount to preserve tab recovery
    useEffect(() => {
      const handleUnload = () => {
        flushDraft();
      };
      window.addEventListener("beforeunload", handleUnload);
      window.addEventListener("pagehide", handleUnload);
      return () => {
        window.removeEventListener("beforeunload", handleUnload);
        window.removeEventListener("pagehide", handleUnload);
        blurDisposableRef.current?.dispose();
        blurDisposableRef.current = null;
        flushDraft();
      };
    }, [flushDraft]);

    const handleChange = useCallback(
      (val: string) => {
        draftRef.current = val;
        onDraftEditRef.current?.(val);
        clearDebounce();
        if (debounceMs > 0) {
          debounceTimerRef.current = setTimeout(() => {
            debounceTimerRef.current = undefined;
            if (draftRef.current !== lastPersistedRef.current) {
              lastPersistedRef.current = draftRef.current;
              onPersistRef.current(draftRef.current);
            }
          }, debounceMs);
        }
      },
      [clearDebounce, debounceMs],
    );

    const handleRunClick = useCallback(() => {
      const current = flushDraft();
      onExecuteRef.current(current);
    }, [flushDraft]);

    const handleFormat = useCallback(() => {
      void editorRef.current?.getAction("editor.action.formatDocument")?.run();
    }, []);

    const handleEditorDidMount: OnMount = useCallback(
      (editor, monaco) => {
        editorRef.current = editor;

        if (
          typeof editor.setValue === "function" &&
          (typeof editor.getValue !== "function" || editor.getValue() !== draftRef.current)
        ) {
          editor.setValue(draftRef.current);
        }

        blurDisposableRef.current?.dispose();
        blurDisposableRef.current =
          typeof editor.onDidBlurEditorText === "function"
            ? editor.onDidBlurEditorText(() => {
                flushDraft();
              })
            : null;

        onEditorMountRef.current?.(editor, monaco);
      },
      [flushDraft],
    );

    return (
      <Card className="bg-card border-border shadow-sm flex-shrink-0">
        <CardContent className="p-3">
          <LqlCodeEditor
            value={storeQuery}
            onChange={handleChange}
            ariaLabel="LQL query editor"
            editorClassName="h-28"
            onMount={handleEditorDidMount}
            onExecute={handleRunClick}
            getCustomAttributes={getCustomAttributes}
            renderFooter={({ tabFocusToggle }) => (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Select
                    aria-label="Database connection"
                    value={activeDatabaseConnection}
                    onChange={(event) => onDatabaseConnectionChange(event.target.value)}
                    className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-xs"
                  >
                    <option value="">Primary connection</option>
                    {databaseConnections.map((connection) => (
                      <option key={connection.name} value={connection.name}>
                        {connection.name} ({connection.backend})
                      </option>
                    ))}
                  </Select>
                  <Button
                    onClick={handleRunClick}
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

                  {isRunning && onCancel && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onCancel}
                      className="h-8 gap-1.5 border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:border-destructive/60 hover:text-destructive font-medium shrink-0"
                    >
                      <Square aria-hidden="true" className="h-3 w-3 fill-current" />
                      Cancel
                    </Button>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleFormat}
                    title="Format LQL (Shift+Alt+F)"
                    className="h-8 gap-1.5 text-xs shrink-0"
                  >
                    <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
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
                  busy={status === "loading" || isRunning}
                  className="flex items-center gap-3 text-xs text-muted-foreground shrink-0"
                >
                  {liveDiagnosticCount > 0 || liveCheckStatus === "error" ? (
                    <div
                      data-testid="live-check-status"
                      className="flex items-center gap-1.5 text-red-400 font-medium"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                      <span>
                        {liveDiagnosticCount > 0
                          ? `Live check: ${liveDiagnosticCount} ${liveDiagnosticCount === 1 ? "error" : "errors"}`
                          : "Live check: error"}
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
                  ) : liveCheckStatus === "unavailable" ||
                    liveCheckStatus === "denied" ||
                    liveCheckStatus === "failed" ? (
                    <div
                      data-testid="live-check-status"
                      className="flex items-center gap-1.5 text-muted-foreground"
                    >
                      <span>
                        {liveCheckStatus === "unavailable"
                          ? "Live check: unavailable"
                          : liveCheckStatus === "denied"
                            ? "Live check: access denied"
                            : "Live check: failed"}
                      </span>
                    </div>
                  ) : null}

                  {(liveDiagnosticCount > 0 || liveCheckStatus !== "idle") && (
                    <span className="text-border">|</span>
                  )}
                  {status === "error" ? (
                    <span className="font-mono text-status-error flex items-center gap-1">
                      <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
                      Query failed
                    </span>
                  ) : status === "loading" ? (
                    <span className="font-mono flex items-center gap-1">
                      <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      Running...
                    </span>
                  ) : (
                    <>
                      {isRunning && <span className="sr-only">Running LQL query...</span>}
                      {durationMs !== undefined && (
                        <div className="flex items-center gap-1 font-mono">
                          <Zap aria-hidden="true" className="h-3.5 w-3.5 text-status-warning" />
                          <span>{durationMs}ms</span>
                        </div>
                      )}
                      <span className="font-mono tabular-nums">{rowCount.toLocaleString()} rows</span>
                      {(isTruncated || isCompletenessUnknown || isIncomplete) && (
                        <span
                          title={
                            isTruncated
                              ? "More matching events exist on the server."
                              : isCompletenessUnknown
                                ? "Collector did not report truncation metadata; results may be capped at the server limit."
                                : "Offset-paginated across multiple requests; events arriving between pages may be missing, shifted, or duplicated."
                          }
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-status-warning-surface border border-status-warning-border text-status-warning text-[10px] font-medium"
                        >
                          <AlertTriangle aria-hidden="true" className="h-2.5 w-2.5" />
                          {isTruncated
                            ? "Truncated"
                            : isCompletenessUnknown
                              ? "Completeness unknown"
                              : "Incomplete"}
                        </span>
                      )}
                    </>
                  )}
                </LiveStatus>
              </div>
            )}
          />
        </CardContent>
      </Card>
    );
  }),
);
