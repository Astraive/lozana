import { useCallback } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { useAppStore } from "@/stores/app.store";
import { registerLqlLanguage, LQL_LANGUAGE_ID } from "@/lib/lql/monaco-lql";
import { registerLqlCompletionProvider } from "@/lib/lql/completion-provider";

export interface LqlEditorProps {
  value: string;
  onChange?: (value: string) => void;
  height?: string | number;
  className?: string;
  onMount?: OnMount;
  options?: MonacoType.editor.IStandaloneEditorConstructionOptions;
  readOnly?: boolean;
  getCustomAttributes?: () => string[];
}

function resolveMonacoTheme(theme: "dark" | "light" | "system"): "lozana-light" | "lozana-dark" {
  if (theme === "light") return "lozana-light";
  if (theme === "system" && typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "lozana-dark"
      : "lozana-light";
  }
  return "lozana-dark";
}

export function LqlEditor({
  value,
  onChange,
  height = "100%",
  className,
  onMount,
  options,
  readOnly = false,
  getCustomAttributes,
}: LqlEditorProps) {
  const theme = useAppStore((state) => state.theme);
  const monacoTheme = resolveMonacoTheme(theme);

  const handleBeforeMount: BeforeMount = useCallback(
    (monaco) => {
      registerLqlLanguage(monaco);
      registerLqlCompletionProvider(monaco, getCustomAttributes);
    },
    [getCustomAttributes]
  );

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      registerLqlLanguage(monaco);
      registerLqlCompletionProvider(monaco, getCustomAttributes);
      onMount?.(editor, monaco);
    },
    [getCustomAttributes, onMount]
  );

  return (
    <div className={className} style={typeof height === "number" ? { height } : undefined}>
      <Editor
        height={height}
        language={LQL_LANGUAGE_ID}
        theme={monacoTheme}
        value={value}
        onChange={(val) => onChange?.(val ?? "")}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
        options={{
          minimap: { enabled: false },
          fontSize: 13,
          lineNumbers: "on",
          lineNumbersMinChars: 3,
          scrollBeyondLastLine: false,
          wordWrap: "on",
          automaticLayout: true,
          padding: { top: 8, bottom: 8 },
          suggestOnTriggerCharacters: true,
          fixedOverflowWidgets: true,
          readOnly,
          ...options,
        }}
      />
    </div>
  );
}
