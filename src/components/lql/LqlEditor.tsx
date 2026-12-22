import { useCallback, useEffect, useMemo, useRef } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { useTheme } from "@/components/layout/theme-provider";
import { LQL_LANGUAGE_ID } from "@/lib/lql/monaco-lql";
import { initializeLqlMonaco } from "@/lib/lql/setup";
import * as completionProvider from "@/lib/lql/completion-provider";
import { attachLqlCustomAttributes } from "@/lib/lql/completion-scope";
import {
  attachLqlDiagnostics,
  LQL_MARKER_OWNER,
  mapLqlDiagnosticsToMarkers,
} from "@/lib/lql/diagnostics";
import type { LqlDiagnostic } from "@/lib/api/events";
import { cn } from "@/lib/utils";

export interface LqlEditorProps {
  value: string;
  onChange?: (value: string) => void;
  height?: string | number;
  className?: string;
  ariaLabel?: string;
  customAttributes?: readonly string[];
  diagnostics?: readonly LqlDiagnostic[];
  executedQuery?: string;
  onExecute?: () => void;
  onMount?: OnMount;
  options?: MonacoType.editor.IStandaloneEditorConstructionOptions;
  readOnly?: boolean;
  getCustomAttributes?: () => string[];
  disableDiagnostics?: boolean;
}

const DEFAULT_OPTIONS: MonacoType.editor.IStandaloneEditorConstructionOptions = {
  minimap: { enabled: false },
  // LQL queries are flat pipelines; disabling stickyScroll and occurrencesHighlight
  // also avoids Monaco 0.55.1's WordHighlighter/StickyModelProvider rejecting
  // pending Delayer promises with an uncaught Canceled error when a dialog-hosted
  // editor disposes its model shortly after typing.
  stickyScroll: { enabled: false },
  occurrencesHighlight: "off",
  fontSize: 13,
  lineNumbers: "on",
  lineNumbersMinChars: 3,
  scrollBeyondLastLine: false,
  wordWrap: "on",
  automaticLayout: true,
  padding: { top: 6, bottom: 6 },
  suggestOnTriggerCharacters: true,
  fixedOverflowWidgets: true,
};

export function resolveMonacoLqlTheme(resolvedTheme: "dark" | "light"): "lozana-dark" | "lozana-light" {
  return resolvedTheme === "light" ? "lozana-light" : "lozana-dark";
}

export function LqlEditor({
  value,
  onChange,
  height = "100%",
  className,
  ariaLabel = "LQL Query",
  customAttributes,
  diagnostics,
  executedQuery,
  onExecute,
  onMount,
  options,
  readOnly,
  getCustomAttributes,
  disableDiagnostics = false,
}: LqlEditorProps) {
  const { resolvedTheme } = useTheme();
  const monacoTheme = resolveMonacoLqlTheme(resolvedTheme);

  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
  const modelUriRef = useRef<string | null>(null);
  const customAttributesRef = useRef<readonly string[]>(customAttributes ?? []);
  const onExecuteRef = useRef<(() => void) | undefined>(onExecute);
  const valueRef = useRef<string>(value);

  useEffect(() => {
    customAttributesRef.current = customAttributes ?? [];
  }, [customAttributes]);

  useEffect(() => {
    onExecuteRef.current = onExecute;
  }, [onExecute]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const getCustomAttributesRef = useRef<(() => string[]) | undefined>(getCustomAttributes);
  const customAttributesDisposableRef = useRef<{ dispose: () => void } | null>(null);

  const hasCustomAttributesProvider =
    getCustomAttributes !== undefined || customAttributes !== undefined;

  const resolveCustomAttributes = useCallback(
    () =>
      getCustomAttributesRef.current
        ? getCustomAttributesRef.current()
        : [...customAttributesRef.current],
    [],
  );

  const clearModelUriRegistration = useCallback(() => {
    if (modelUriRef.current) {
      completionProvider.unregisterLqlModelCustomAttributes?.(modelUriRef.current);
      modelUriRef.current = null;
    }
  }, []);

  const syncModelUriRegistration = useCallback(
    (model: MonacoType.editor.ITextModel | null) => {
      const nextUri = typeof model?.uri?.toString === "function" ? model.uri.toString() : null;
      if (modelUriRef.current && modelUriRef.current !== nextUri) {
        completionProvider.unregisterLqlModelCustomAttributes?.(modelUriRef.current);
        modelUriRef.current = null;
      }
      if (nextUri) {
        modelUriRef.current = nextUri;
        completionProvider.registerLqlModelCustomAttributes?.(nextUri, resolveCustomAttributes);
      }
    },
    [resolveCustomAttributes],
  );

  useEffect(() => {
    getCustomAttributesRef.current = getCustomAttributes;
    customAttributesDisposableRef.current?.dispose();
    customAttributesDisposableRef.current = null;

    const editor = editorRef.current;
    if (editor && hasCustomAttributesProvider) {
      customAttributesDisposableRef.current = attachLqlCustomAttributes(
        editor,
        resolveCustomAttributes,
        {
          onModelSync: syncModelUriRegistration,
          onDispose: clearModelUriRegistration,
        },
      );
    } else {
      clearModelUriRegistration();
    }

    return () => {
      customAttributesDisposableRef.current?.dispose();
      customAttributesDisposableRef.current = null;
    };
  }, [
    getCustomAttributes,
    hasCustomAttributesProvider,
    resolveCustomAttributes,
    syncModelUriRegistration,
    clearModelUriRegistration,
  ]);

  const diagnosticsDisposableRef = useRef<{ dispose: () => void } | null>(null);
  const disableDiagnosticsRef = useRef(disableDiagnostics);
  useEffect(() => {
    disableDiagnosticsRef.current = disableDiagnostics;
  }, [disableDiagnostics]);

  const clearMarkers = useCallback(() => {
    if (disableDiagnosticsRef.current) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || typeof monaco.editor?.setModelMarkers !== "function") return;
    const model = typeof editor.getModel === "function" ? editor.getModel() : null;
    if (model) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
    }
  }, []);

  // Sync diagnostics -> Monaco inline markers. Automatically clears when
  // diagnostics become empty or undefined (e.g. after a valid query runs).
  useEffect(() => {
    if (disableDiagnostics) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || typeof monaco.editor?.setModelMarkers !== "function") return;
    const model = typeof editor.getModel === "function" ? editor.getModel() : null;
    if (!model) return;

    if (!diagnostics || diagnostics.length === 0) {
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, []);
      return;
    }

    const markers = mapLqlDiagnosticsToMarkers(valueRef.current, diagnostics, {
      executedQuery,
      markerSeverity: monaco.MarkerSeverity,
    });
    monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, markers);
  }, [diagnostics, executedQuery, disableDiagnostics]);

  // Unregister per-model dynamic attributes, dispose WASM diagnostics, and clear markers on unmount.
  useEffect(() => {
    return () => {
      diagnosticsDisposableRef.current?.dispose();
      diagnosticsDisposableRef.current = null;
      clearMarkers();
      customAttributesDisposableRef.current?.dispose();
      customAttributesDisposableRef.current = null;
      clearModelUriRegistration();
      editorRef.current = null;
    };
  }, [clearMarkers, clearModelUriRegistration]);

  const handleBeforeMount: BeforeMount = (monaco) => {
    initializeLqlMonaco(monaco);
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    initializeLqlMonaco(monaco);

    const model = typeof editor?.getModel === "function" ? editor.getModel() : null;

    customAttributesDisposableRef.current?.dispose();
    customAttributesDisposableRef.current = hasCustomAttributesProvider
      ? attachLqlCustomAttributes(editor, resolveCustomAttributes, {
          onModelSync: syncModelUriRegistration,
          onDispose: clearModelUriRegistration,
        })
      : null;
    diagnosticsDisposableRef.current?.dispose();
    diagnosticsDisposableRef.current = disableDiagnostics
      ? null
      : attachLqlDiagnostics(editor, monaco);
    if (typeof editor?.addCommand === "function" && monaco?.KeyMod && monaco?.KeyCode) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        onExecuteRef.current?.();
      });
    }

    // Apply any diagnostics already present when the editor finishes mounting.
    if (
      !disableDiagnostics &&
      model &&
      diagnostics &&
      diagnostics.length > 0 &&
      typeof monaco?.editor?.setModelMarkers === "function"
    ) {
      const markers = mapLqlDiagnosticsToMarkers(valueRef.current, diagnostics, {
        executedQuery,
        markerSeverity: monaco.MarkerSeverity,
      });
      monaco.editor.setModelMarkers(model, LQL_MARKER_OWNER, markers);
    }

    onMount?.(editor, monaco);
  };

  const handleChange = (nextValue: string | undefined) => {
    // Clear stale inline error markers as soon as the user edits the query.
    clearMarkers();
    onChange?.(nextValue ?? "");
  };

  const mergedOptions = useMemo<MonacoType.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      ...DEFAULT_OPTIONS,
      ariaLabel,
      ...(readOnly !== undefined ? { readOnly } : {}),
      ...options,
    }),
    [ariaLabel, readOnly, options]
  );

  return (
    <div
      className={cn("h-full w-full overflow-hidden", className)}
      style={typeof height === "number" ? { height } : undefined}
    >
      <Editor
        height={height}
        language={LQL_LANGUAGE_ID}
        theme={monacoTheme}
        value={value}
        onChange={handleChange}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
        loading={
          <div
            aria-busy="true"
            className="h-full w-full bg-editor-surface text-muted-foreground flex items-center px-3 font-mono text-xs"
          >
            Loading LQL editor...
          </div>
        }
        options={mergedOptions}
      />
    </div>
  );
}
