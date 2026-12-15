import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { LQL_LANGUAGE_ID } from "@/lib/lql/monaco-lql";
import { initializeLqlMonaco } from "@/lib/lql/setup";
import { useQueryStore } from "@/stores/query.store";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LiveStatus } from "@/components/ui/live-status";
import { AlignLeft, Play, RefreshCw, Zap } from "lucide-react";

export interface ExploreQueryEditorHandle {
  getDraft: () => string;
  flushDraft: () => string;
  setDraft: (query: string) => void;
}

interface ExploreQueryEditorProps {
  tabId: string;
  storeQuery: string;
  theme: string;
  activeDatabaseConnection: string;
  databaseConnections: { name: string; backend: string }[];
  onDatabaseConnectionChange: (value: string) => void;
  onPersistDraft: (query: string) => void;
  onExecute: (query: string) => void;
  onEditorMount?: OnMount;
  onDraftEdit?: () => void;
  isLoading: boolean;
  durationMs?: number;
  rowCount: number;
  debounceMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 750;

export const ExploreQueryEditor = memo(
  forwardRef<ExploreQueryEditorHandle, ExploreQueryEditorProps>(function ExploreQueryEditor(
    {
      tabId,
      storeQuery,
      theme,
      activeDatabaseConnection,
      databaseConnections,
      onDatabaseConnectionChange,
      onPersistDraft,
      onExecute,
      onEditorMount,
      onDraftEdit,
      isLoading,
      durationMs,
      rowCount,
      debounceMs = DEFAULT_DEBOUNCE_MS,
    },
    ref,
  ) {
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
      (val: string | undefined) => {
        const next = val ?? "";
        draftRef.current = next;
        onDraftEditRef.current?.();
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
        initializeLqlMonaco(
          monaco,
          () => useQueryStore.getState().cachedAttributes,
        );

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

        // Keyboard shortcut: Ctrl+Enter or Cmd+Enter to execute
        if (typeof editor.addCommand === "function" && monaco?.KeyMod && monaco?.KeyCode) {
          editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
            const current = flushDraft();
            onExecuteRef.current(current);
          });
        }

        onEditorMountRef.current?.(editor, monaco);
      },
      [flushDraft],
    );

    return (
      <Card className="bg-card border-border shadow-sm flex-shrink-0">
        <CardContent className="p-3 space-y-2">
          <div className="h-28 rounded-md overflow-hidden border border-border/80 bg-editor-surface">
            <Editor
              height="100%"
              language={LQL_LANGUAGE_ID}
              theme={theme === "light" ? "lozana-light" : "lozana-dark"}
              value={storeQuery}
              defaultValue={storeQuery}
              onChange={handleChange}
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <select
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
              </select>
              <Button
                onClick={handleRunClick}
                disabled={isLoading}
                size="sm"
                className="h-8 gap-1.5 bg-primary text-primary-foreground font-semibold shrink-0"
              >
                {isLoading ? (
                  <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                )}
                {isLoading ? "Running..." : "Run LQL"}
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

            <LiveStatus
              busy={isLoading}
              className="flex items-center gap-3 text-xs text-muted-foreground shrink-0"
            >
              {isLoading && <span className="sr-only">Running LQL query...</span>}
              {durationMs !== undefined && (
                <div className="flex items-center gap-1 font-mono">
                  <Zap aria-hidden="true" className="h-3.5 w-3.5 text-warning" />
                  <span>{durationMs}ms</span>
                </div>
              )}
              <span className="font-mono">{rowCount} rows</span>
            </LiveStatus>
          </div>
        </CardContent>
      </Card>
    );
  }),
);
