// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type * as MonacoType from "monaco-editor";

type MockEditorOptions = MonacoType.editor.IStandaloneEditorConstructionOptions;

interface MockHarness {
  lastOptions: MockEditorOptions | null;
  lastLanguage: string | null;
  lastTheme: string | null;
  tabFocusMode: boolean;
  updateOptions: ReturnType<typeof vi.fn<(next: MockEditorOptions) => void>>;
  addCommand: ReturnType<typeof vi.fn<(keybinding: number, handler: () => void) => void>>;
  commands: Map<number, () => void>;
  configListeners: Array<(event: { hasChanged: (id: number) => boolean }) => void>;
  toggleActionRun: ReturnType<typeof vi.fn<() => void>>;
  domNode: HTMLDivElement;
  editContextNode: HTMLDivElement;
}

const {
  mockRegisterLqlLanguage,
  mockRegisterLqlCompletionProvider,
  harness,
} = vi.hoisted(() => {
  const commands = new Map<number, () => void>();
  const configListeners: Array<(event: { hasChanged: (id: number) => boolean }) => void> = [];
  const domNode = document.createElement("div");
  const editContextNode = document.createElement("div");
  editContextNode.className = "native-edit-context";
  domNode.appendChild(editContextNode);

  const state: MockHarness = {
    lastOptions: null,
    lastLanguage: null,
    lastTheme: null,
    tabFocusMode: true,
    updateOptions: vi.fn<(next: MockEditorOptions) => void>(),
    addCommand: vi.fn<(keybinding: number, handler: () => void) => void>(),
    commands,
    configListeners,
    toggleActionRun: vi.fn<() => void>(),
    domNode,
    editContextNode,
  };

  return {
    mockRegisterLqlLanguage: vi.fn(),
    mockRegisterLqlCompletionProvider: vi.fn(),
    harness: state,
  };
});

vi.mock("@/lib/lql/monaco-lql", () => ({
  LQL_LANGUAGE_ID: "lql",
  registerLqlLanguage: mockRegisterLqlLanguage,
}));

vi.mock("@/lib/lql/completion-provider", () => ({
  registerLqlCompletionProvider: mockRegisterLqlCompletionProvider,
}));

vi.mock("@monaco-editor/react", async () => {
  const React = await import("react");

  return {
    default: function MockMonacoEditor({
      value,
      onChange,
      language,
      theme,
      options,
      beforeMount,
      onMount,
    }: {
      value?: string;
      onChange?: (val: string) => void;
      language?: string;
      theme?: string;
      options?: MockEditorOptions;
      beforeMount?: (monaco: typeof MonacoType) => void;
      onMount?: (
        editor: MonacoType.editor.IStandaloneCodeEditor,
        monaco: typeof MonacoType
      ) => void;
    }) {
      const mountedRef = React.useRef(false);

      harness.lastOptions = options ?? null;
      harness.lastLanguage = language ?? null;
      harness.lastTheme = theme ?? null;
      if (typeof options?.tabFocusMode === "boolean") {
        harness.tabFocusMode = options.tabFocusMode;
      }

      React.useEffect(() => {
        if (mountedRef.current) return;
        mountedRef.current = true;

        const monacoMock = {
          KeyMod: { CtrlCmd: 2048, WinCtrl: 256 },
          KeyCode: { Enter: 3, KeyM: 43 },
          editor: {
            EditorOption: {
              tabFocusMode: 164,
            },
          },
        } as unknown as typeof MonacoType;

        beforeMount?.(monacoMock);

        const editorMock = {
          getDomNode: () => harness.domNode,
          getOption: (optionId: number) =>
            optionId === 164 ? harness.tabFocusMode : undefined,
          updateOptions: (next: MockEditorOptions) => {
            harness.updateOptions(next);
            if (typeof next.tabFocusMode === "boolean") {
              harness.tabFocusMode = next.tabFocusMode;
            }
          },
          onDidChangeConfiguration: (
            listener: (event: { hasChanged: (id: number) => boolean }) => void
          ) => {
            harness.configListeners.push(listener);
            return {
              dispose: () => {
                const idx = harness.configListeners.indexOf(listener);
                if (idx >= 0) harness.configListeners.splice(idx, 1);
              },
            };
          },
          addCommand: (keybinding: number, handler: () => void) => {
            harness.addCommand(keybinding, handler);
            harness.commands.set(keybinding, handler);
            return `cmd-${keybinding}`;
          },
          getAction: (id: string) =>
            id === "editor.action.toggleTabFocusMode"
              ? { run: harness.toggleActionRun }
              : null,
        } as unknown as MonacoType.editor.IStandaloneCodeEditor;

        onMount?.(editorMock, monacoMock);
      }, [beforeMount, onMount]);

      return (
        <textarea
          data-testid="mock-monaco-editor"
          aria-label={options?.ariaLabel}
          value={value ?? ""}
          onChange={(e) => onChange?.(e.target.value)}
        />
      );
    },
  };
});

import { LqlCodeEditor } from "@/components/lql/LqlCodeEditor";

describe("LqlCodeEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.lastOptions = null;
    harness.lastLanguage = null;
    harness.lastTheme = null;
    harness.tabFocusMode = true;
    harness.commands.clear();
    harness.configListeners.length = 0;
    harness.editContextNode.removeAttribute("aria-describedby");
  });

  afterEach(() => {
    cleanup();
  });

  it("enables tabFocusMode by default, sets descriptive ariaLabel, and registers LQL in beforeMount", () => {
    render(
      <LqlCodeEditor
        value="from events | limit 100"
        onChange={() => {}}
        ariaLabel="LQL query editor"
      />
    );

    expect(harness.lastLanguage).toBe("lql");
    expect(harness.lastOptions?.tabFocusMode).toBe(true);
    expect(harness.lastOptions?.ariaLabel).toBe("LQL query editor");
    expect(mockRegisterLqlLanguage).toHaveBeenCalled();
    expect(mockRegisterLqlCompletionProvider).toHaveBeenCalled();

    const toggleButton = screen.getByRole("button", { name: /Tab: Move Focus/i });
    expect(toggleButton.getAttribute("aria-pressed")).toBe("true");
    expect(toggleButton.textContent).toContain("Ctrl+M");
  });

  it("links the keyboard hint via aria-describedby on Monaco's editContext element", () => {
    render(
      <LqlCodeEditor
        value="from events"
        onChange={() => {}}
        ariaLabel="LQL query editor"
      />
    );

    const describedById = harness.editContextNode.getAttribute("aria-describedby");
    expect(describedById).toBeTruthy();
    const hintEl = document.getElementById(describedById!);
    expect(hintEl).toBeTruthy();
    expect(hintEl?.textContent).toContain("Tab or Shift+Tab");
    expect(hintEl?.textContent).toContain("Control+M");
  });

  it("toggles between Tab: Move Focus and Tab: Indent via button click and announces via aria-live", () => {
    render(
      <LqlCodeEditor
        value="from events"
        onChange={() => {}}
        ariaLabel="Panel LQL query editor"
      />
    );

    const statusRegion = screen.getByRole("status");
    expect(statusRegion.getAttribute("aria-live")).toBe("polite");
    expect(statusRegion.textContent).toBe("");

    const toggleButton = screen.getByRole("button", { name: /Tab: Move Focus/i });
    fireEvent.click(toggleButton);

    expect(harness.updateOptions).toHaveBeenCalledWith({ tabFocusMode: false });
    expect(toggleButton.textContent).toContain("Tab: Indent");
    expect(toggleButton.getAttribute("aria-pressed")).toBe("false");
    expect(statusRegion.textContent).toContain("inserts indentation");

    fireEvent.click(toggleButton);

    expect(harness.updateOptions).toHaveBeenCalledWith({ tabFocusMode: true });
    expect(toggleButton.textContent).toContain("Tab: Move Focus");
    expect(toggleButton.getAttribute("aria-pressed")).toBe("true");
    expect(statusRegion.textContent).toContain("moves focus");
  });

  it("syncs button state when Monaco configuration changes tabFocusMode externally", () => {
    render(
      <LqlCodeEditor
        value="from events"
        onChange={() => {}}
        ariaLabel="LQL query editor"
      />
    );

    expect(harness.configListeners.length).toBeGreaterThan(0);

    act(() => {
      harness.tabFocusMode = false;
      for (const listener of harness.configListeners) {
        listener({ hasChanged: (id: number) => id === 164 });
      }
    });

    const toggleButton = screen.getByRole("button", { name: /Tab: Indent/i });
    expect(toggleButton.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toContain("inserts indentation");
  });

  it("wires Ctrl/Cmd+Enter to onExecute and Ctrl+M to toggleTabFocusMode", () => {
    const onExecute = vi.fn();
    render(
      <LqlCodeEditor
        value="from events"
        onChange={() => {}}
        ariaLabel="LQL query editor"
        onExecute={onExecute}
      />
    );

    // CtrlCmd (2048) | Enter (3) = 2051
    const execHandler = harness.commands.get(2048 | 3);
    expect(execHandler).toBeDefined();
    execHandler?.();
    expect(onExecute).toHaveBeenCalledTimes(1);

    // CtrlCmd (2048) | KeyM (43) = 2091
    const toggleHandler = harness.commands.get(2048 | 43);
    expect(toggleHandler).toBeDefined();
    act(() => {
      toggleHandler?.();
    });
    expect(screen.getByRole("button", { name: /Tab: Indent/i })).toBeTruthy();
  });
});
