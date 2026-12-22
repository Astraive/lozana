import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { OnMount } from "@monaco-editor/react";
import type * as MonacoType from "monaco-editor";
import { LqlEditor } from "@/components/lql/LqlEditor";
import type { LqlDiagnostic } from "@/lib/api/events";
import { cn } from "@/lib/cn";

export interface LqlCodeEditorFooterControls {
  tabFocusToggle: ReactNode;
  tabFocusMode: boolean;
}

export interface LqlCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  height?: string | number;
  className?: string;
  editorClassName?: string;
  defaultTabFocusMode?: boolean;
  customAttributes?: readonly string[];
  diagnostics?: readonly LqlDiagnostic[];
  executedQuery?: string;
  onExecute?: () => void;
  onMount?: OnMount;
  options?: MonacoType.editor.IStandaloneEditorConstructionOptions;
  getCustomAttributes?: () => string[];
  disableDiagnostics?: boolean;
  renderFooter?: (controls: LqlCodeEditorFooterControls) => ReactNode;
}

function attachAriaDescribedBy(domNode: HTMLElement | null, descriptionId: string): void {
  if (!domNode) return;
  const targets = domNode.querySelectorAll<HTMLElement>(
    ".native-edit-context, textarea.inputarea"
  );
  targets.forEach((target) => {
    const existing = target.getAttribute("aria-describedby") ?? "";
    const ids = existing.split(/\s+/).filter(Boolean);
    if (!ids.includes(descriptionId)) {
      ids.push(descriptionId);
      target.setAttribute("aria-describedby", ids.join(" "));
    }
  });
}

export function LqlCodeEditor({
  value,
  onChange,
  ariaLabel,
  height = "100%",
  className,
  editorClassName,
  defaultTabFocusMode = true,
  customAttributes,
  diagnostics,
  executedQuery,
  onExecute,
  onMount,
  options,
  getCustomAttributes,
  disableDiagnostics,
  renderFooter,
}: LqlCodeEditorProps) {
  const descriptionId = useId();

  const [tabFocusMode, setTabFocusMode] = useState<boolean>(defaultTabFocusMode);
  const [announcement, setAnnouncement] = useState<string>("");

  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoType | null>(null);
  const configDisposableRef = useRef<MonacoType.IDisposable | null>(null);
  const tabFocusModeRef = useRef<boolean>(tabFocusMode);

  useEffect(() => {
    tabFocusModeRef.current = tabFocusMode;
  }, [tabFocusMode]);

  useEffect(() => {
    return () => {
      configDisposableRef.current?.dispose();
      configDisposableRef.current = null;
    };
  }, []);

  const announceModeChange = useCallback((nextMode: boolean) => {
    setAnnouncement(
      nextMode
        ? "Tab key now moves focus out of the LQL editor. Press Control+M to switch to indentation."
        : "Tab key now inserts indentation in the LQL editor. Press Control+M to switch back to moving focus."
    );
  }, []);

  const applyTabFocusMode = useCallback(
    (nextMode: boolean) => {
      const editor = editorRef.current;
      const monaco = monacoRef.current;
      const tabFocusOptionId = monaco?.editor?.EditorOption?.tabFocusMode;

      setTabFocusMode(nextMode);
      tabFocusModeRef.current = nextMode;
      announceModeChange(nextMode);

      if (!editor) return;

      editor.updateOptions({ tabFocusMode: nextMode });

      // Monaco computes effective tabFocusMode as (options.tabFocusMode || global TabFocus).
      // If switching to indent mode (false) while global TabFocus is true, toggle the global action too.
      if (!nextMode && tabFocusOptionId !== undefined) {
        const effective = editor.getOption(tabFocusOptionId);
        if (effective) {
          void editor.getAction("editor.action.toggleTabFocusMode")?.run();
        }
      }
    },
    [announceModeChange]
  );

  const toggleTabFocusMode = useCallback(() => {
    applyTabFocusMode(!tabFocusModeRef.current);
  }, [applyTabFocusMode]);

  const toggleTabFocusModeRef = useRef(toggleTabFocusMode);
  useEffect(() => {
    toggleTabFocusModeRef.current = toggleTabFocusMode;
  }, [toggleTabFocusMode]);

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;

      const domNode = typeof editor.getDomNode === "function" ? editor.getDomNode() : null;
      attachAriaDescribedBy(domNode, descriptionId);

      // Keep button state in sync if Monaco's tabFocusMode changes via command palette or action
      const tabFocusOptionId = monaco.editor?.EditorOption?.tabFocusMode;
      if (tabFocusOptionId !== undefined && typeof editor.onDidChangeConfiguration === "function") {
        configDisposableRef.current?.dispose();
        configDisposableRef.current = editor.onDidChangeConfiguration((event) => {
          if (event.hasChanged(tabFocusOptionId)) {
            const current = Boolean(editor.getOption(tabFocusOptionId));
            if (current !== tabFocusModeRef.current) {
              tabFocusModeRef.current = current;
              setTabFocusMode(current);
              announceModeChange(current);
            }
          }
        });
      }

      // Bind Ctrl+M (and Cmd+M) so toggling works reliably with tabFocusMode: true default
      if (typeof editor.addCommand === "function" && monaco.KeyMod && monaco.KeyCode) {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyM, () => {
          toggleTabFocusModeRef.current();
        });
        editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.KeyM, () => {
          toggleTabFocusModeRef.current();
        });
      }

      onMount?.(editor, monaco);
    },
    [announceModeChange, descriptionId, onMount]
  );

  const mergedOptions = useMemo<MonacoType.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      ...options,
      ariaLabel,
      tabFocusMode,
    }),
    [ariaLabel, options, tabFocusMode]
  );

  const descriptionText = useMemo(() => {
    const base = tabFocusMode
      ? "Press Tab or Shift+Tab to move focus out of the editor. Press Control+M to switch Tab to indentation."
      : "Tab inserts indentation. Press Control+M to switch Tab back to moving focus out of the editor.";
    return onExecute ? `${base} Press Control+Enter to run query.` : base;
  }, [onExecute, tabFocusMode]);

  const tabFocusToggle = (
    <button
      type="button"
      aria-pressed={tabFocusMode}
      aria-describedby={descriptionId}
      onClick={toggleTabFocusMode}
      title={
        tabFocusMode
          ? "Tab moves focus out of the editor (Ctrl+M to switch to indentation)"
          : "Tab inserts indentation (Ctrl+M to switch to moving focus)"
      }
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
        tabFocusMode
          ? "bg-transparent border-border text-muted-foreground hover:text-foreground hover:border-foreground/30"
          : "bg-primary/15 border-primary/40 text-foreground hover:bg-primary/20"
      )}
    >
      <span>{tabFocusMode ? "Tab: Move Focus" : "Tab: Indent"}</span>
      <kbd className="px-1.5 py-0.5 rounded bg-muted/60 border border-border text-[10px] font-mono text-muted-foreground">
        Ctrl+M
      </kbd>
    </button>
  );

  return (
    <div className={cn("space-y-2", className)}>
      <div
        className={cn(
          "rounded-md overflow-hidden border border-border/80 bg-editor-surface transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/50",
          editorClassName
        )}
      >
        <LqlEditor
          height={height}
          value={value}
          onChange={onChange}
          customAttributes={customAttributes}
          diagnostics={diagnostics}
          executedQuery={executedQuery}
          onExecute={onExecute}
          onMount={handleMount}
          options={mergedOptions}
          getCustomAttributes={getCustomAttributes}
          disableDiagnostics={disableDiagnostics}
        />
      </div>

      <span id={descriptionId} className="sr-only">
        {descriptionText}
      </span>

      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </span>

      {renderFooter ? (
        renderFooter({ tabFocusToggle, tabFocusMode })
      ) : (
        <div className="flex items-center justify-end">{tabFocusToggle}</div>
      )}
    </div>
  );
}
