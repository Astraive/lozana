import { useEffect, useRef } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { useTheme } from "@/components/layout/theme-provider";
import { LQL_LANGUAGE_ID } from "@/lib/lql/monaco-lql";
import { initializeLqlMonaco } from "@/lib/lql/setup";
import { attachLqlDiagnostics } from "@/lib/lql/diagnostics";

export interface LqlEditorProps {
  value: string;
  onChange?: (value: string) => void;
  onExecute?: () => void;
  onMount?: OnMount;
  height?: string | number;
  options?: MonacoType.editor.IStandaloneEditorConstructionOptions;
}

const DEFAULT_OPTIONS: MonacoType.editor.IStandaloneEditorConstructionOptions = {
  minimap: { enabled: false },
  fontSize: 13,
  lineNumbers: "on",
  lineNumbersMinChars: 3,
  scrollBeyondLastLine: false,
  wordWrap: "on",
  automaticLayout: true,
  padding: { top: 6, bottom: 6 },
  suggestOnTriggerCharacters: true,
};

export function resolveMonacoLqlTheme(resolvedTheme: "dark" | "light"): "lozana-dark" | "lozana-light" {
  return resolvedTheme === "light" ? "lozana-light" : "lozana-dark";
}

export function LqlEditor({
  value,
  onChange,
  onExecute,
  onMount,
  height = "100%",
  options,
}: LqlEditorProps) {
  const { resolvedTheme } = useTheme();
  const monacoTheme = resolveMonacoLqlTheme(resolvedTheme);

  const onExecuteRef = useRef(onExecute);
  useEffect(() => {
    onExecuteRef.current = onExecute;
  }, [onExecute]);

  const diagnosticsDisposableRef = useRef<{ dispose: () => void } | null>(null);
  useEffect(() => {
    return () => {
      diagnosticsDisposableRef.current?.dispose();
      diagnosticsDisposableRef.current = null;
    };
  }, []);

  const handleBeforeMount: BeforeMount = (monaco) => {
    initializeLqlMonaco(monaco);
  };

  const handleMount: OnMount = (editor, monaco) => {
    initializeLqlMonaco(monaco);
    diagnosticsDisposableRef.current?.dispose();
    diagnosticsDisposableRef.current = attachLqlDiagnostics(editor, monaco);
    if (typeof editor?.addCommand === "function" && monaco?.KeyMod && monaco?.KeyCode) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        onExecuteRef.current?.();
      });
    }
    onMount?.(editor, monaco);
  };

  return (
    <Editor
      height={height}
      language={LQL_LANGUAGE_ID}
      theme={monacoTheme}
      value={value}
      onChange={(val) => onChange?.(val ?? "")}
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
      options={{
        ...DEFAULT_OPTIONS,
        ...options,
      }}
    />
  );
}
