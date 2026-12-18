// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type * as MonacoType from "monaco-editor";

const editorPropsSpy = vi.hoisted(() => ({
  lastProps: null as Record<string, unknown> | null,
}));

const registerLqlLanguageSpy = vi.hoisted(() => vi.fn());
const registerLqlCompletionProviderSpy = vi.hoisted(() => vi.fn());
const disposeDiagnosticsSpy = vi.hoisted(() => vi.fn());
const attachLqlDiagnosticsSpy = vi.hoisted(() =>
  vi.fn(() => ({ dispose: disposeDiagnosticsSpy }))
);

vi.mock("@monaco-editor/react", () => ({
  default: (props: Record<string, unknown>) => {
    editorPropsSpy.lastProps = props;
    return <div data-testid="mock-monaco-editor" data-theme={String(props.theme ?? "")} />;
  },
}));

vi.mock("@/lib/lql/monaco-lql", () => ({
  LQL_LANGUAGE_ID: "lql",
  registerLqlLanguage: registerLqlLanguageSpy,
}));

vi.mock("@/lib/lql/completion-provider", () => ({
  registerLqlCompletionProvider: registerLqlCompletionProviderSpy,
}));

vi.mock("@/lib/lql/diagnostics", () => ({
  attachLqlDiagnostics: attachLqlDiagnosticsSpy,
}));

import { ThemeProvider } from "@/components/layout/theme-provider";
import { LqlEditor, resolveMonacoLqlTheme } from "@/components/lql/LqlEditor";
import { getModelCustomAttributes } from "@/lib/lql/completion-scope";

function installMatchMedia(prefersDark: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn(() => ({
      matches: prefersDark,
      media: "(prefers-color-scheme: dark)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("LqlEditor component", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    localStorage.clear();
    editorPropsSpy.lastProps = null;
    registerLqlLanguageSpy.mockClear();
    registerLqlCompletionProviderSpy.mockClear();
    attachLqlDiagnosticsSpy.mockClear();
    disposeDiagnosticsSpy.mockClear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("maps resolvedTheme to lozana-dark and lozana-light", () => {
    expect(resolveMonacoLqlTheme("dark")).toBe("lozana-dark");
    expect(resolveMonacoLqlTheme("light")).toBe("lozana-light");
  });

  it("registers LQL language and completion provider during beforeMount", () => {
    installMatchMedia(true);
    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events | limit 10" />
        </ThemeProvider>
      );
    });

    const beforeMount = editorPropsSpy.lastProps?.beforeMount as
      | ((monaco: typeof MonacoType) => void)
      | undefined;
    expect(typeof beforeMount).toBe("function");

    const fakeMonaco = {} as typeof MonacoType;
    beforeMount?.(fakeMonaco);

    expect(registerLqlLanguageSpy).toHaveBeenCalledWith(fakeMonaco);
    expect(registerLqlCompletionProviderSpy).toHaveBeenCalledWith(fakeMonaco, undefined);
  });

  it("resolves lozana-dark in system dark mode and lozana-light in system light mode", () => {
    localStorage.setItem("lozana-theme", "system");
    installMatchMedia(true);

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" />
        </ThemeProvider>
      );
    });
    expect(editorPropsSpy.lastProps?.theme).toBe("lozana-dark");

    act(() => root.unmount());
    root = createRoot(container);
    installMatchMedia(false);

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" />
        </ThemeProvider>
      );
    });
    expect(editorPropsSpy.lastProps?.theme).toBe("lozana-light");
  });

  it("binds Ctrl/Cmd+Enter to onExecute in onMount", () => {
    installMatchMedia(true);
    const onExecute = vi.fn();

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" onExecute={onExecute} />
        </ThemeProvider>
      );
    });

    const onMount = editorPropsSpy.lastProps?.onMount as
      | ((editor: unknown, monaco: unknown) => void)
      | undefined;
    expect(typeof onMount).toBe("function");

    let boundCommand: (() => void) | undefined;
    const fakeEditor = {
      addCommand: vi.fn((_keybinding: number, handler: () => void) => {
        boundCommand = handler;
      }),
    };
    const fakeMonaco = {
      KeyMod: { CtrlCmd: 2048 },
      KeyCode: { Enter: 3 },
    };

    onMount?.(fakeEditor, fakeMonaco);
    expect(fakeEditor.addCommand).toHaveBeenCalledWith(2048 | 3, expect.any(Function));

    boundCommand?.();
    expect(onExecute).toHaveBeenCalledTimes(1);
  });

  it("attaches LQL diagnostics on mount and disposes them on unmount", () => {
    installMatchMedia(true);

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" />
        </ThemeProvider>
      );
    });

    const onMount = editorPropsSpy.lastProps?.onMount as
      | ((editor: unknown, monaco: unknown) => void)
      | undefined;
    const fakeEditor = { addCommand: vi.fn() };
    const fakeMonaco = { KeyMod: { CtrlCmd: 2048 }, KeyCode: { Enter: 3 } };

    onMount?.(fakeEditor, fakeMonaco);
    expect(attachLqlDiagnosticsSpy).toHaveBeenCalledWith(fakeEditor, fakeMonaco);
    expect(disposeDiagnosticsSpy).not.toHaveBeenCalled();

    act(() => root.unmount());
    expect(disposeDiagnosticsSpy).toHaveBeenCalledTimes(1);
  });

  it("skips attaching built-in LQL diagnostics when disableDiagnostics is true", () => {
    installMatchMedia(true);

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" disableDiagnostics />
        </ThemeProvider>
      );
    });

    const onMount = editorPropsSpy.lastProps?.onMount as
      | ((editor: unknown, monaco: unknown) => void)
      | undefined;
    const fakeEditor = { addCommand: vi.fn() };
    const fakeMonaco = { KeyMod: { CtrlCmd: 2048 }, KeyCode: { Enter: 3 } };

    onMount?.(fakeEditor, fakeMonaco);
    expect(attachLqlDiagnosticsSpy).not.toHaveBeenCalled();
  });

  it("disables stickyScroll by default and keeps options referentially stable across value updates", () => {
    installMatchMedia(true);
    const customOptions = { fontSize: 12.5 };

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" options={customOptions} />
        </ThemeProvider>
      );
    });

    const firstOptions = editorPropsSpy.lastProps?.options as
      | MonacoType.editor.IStandaloneEditorConstructionOptions
      | undefined;
    expect(firstOptions?.stickyScroll).toEqual({ enabled: false });
    expect(firstOptions?.occurrencesHighlight).toBe("off");
    expect(firstOptions?.fontSize).toBe(12.5);

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events | take 10" options={customOptions} />
        </ThemeProvider>
      );
    });

    expect(editorPropsSpy.lastProps?.options).toBe(firstOptions);
  });

  it("isolates custom attributes to the owning editor model and disposes them on scope change and unmount", () => {
    installMatchMedia(true);
    const getAttrsConnA = () => ["attrs.tenant_tier"];
    const getAttrsConnB = () => ["attrs.billing_region"];

    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" getCustomAttributes={getAttrsConnA} />
        </ThemeProvider>
      );
    });

    const onMount = editorPropsSpy.lastProps?.onMount as
      | ((editor: unknown, monaco: unknown) => void)
      | undefined;

    const modelA = {} as MonacoType.editor.ITextModel;
    const otherModel = {} as MonacoType.editor.ITextModel;
    const disposeModelListener = vi.fn();
    const disposeEditorListener = vi.fn();
    const fakeEditor = {
      addCommand: vi.fn(),
      getModel: vi.fn(() => modelA),
      onDidChangeModel: vi.fn(() => ({ dispose: disposeModelListener })),
      onDidDispose: vi.fn(() => ({ dispose: disposeEditorListener })),
    };
    const fakeMonaco = { KeyMod: { CtrlCmd: 2048 }, KeyCode: { Enter: 3 } };

    onMount?.(fakeEditor, fakeMonaco);

    // Must not pass getCustomAttributes globally into registerLqlCompletionProvider
    expect(registerLqlCompletionProviderSpy).toHaveBeenCalledWith(fakeMonaco, undefined);
    expect(getModelCustomAttributes(modelA)).toEqual(["attrs.tenant_tier"]);
    expect(getModelCustomAttributes(otherModel)).toBeNull();

    // Changing getCustomAttributes disposes the previous scope and binds the new one
    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" getCustomAttributes={getAttrsConnB} />
        </ThemeProvider>
      );
    });
    expect(disposeModelListener).toHaveBeenCalledTimes(1);
    expect(disposeEditorListener).toHaveBeenCalledTimes(1);
    expect(getModelCustomAttributes(modelA)).toEqual(["attrs.billing_region"]);

    // Clearing getCustomAttributes disposes the scope completely
    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" getCustomAttributes={undefined} />
        </ThemeProvider>
      );
    });
    expect(getModelCustomAttributes(modelA)).toBeNull();

    // Re-attaching and unmounting disposes the scope on unmount
    act(() => {
      root.render(
        <ThemeProvider>
          <LqlEditor value="from events" getCustomAttributes={getAttrsConnA} />
        </ThemeProvider>
      );
    });
    expect(getModelCustomAttributes(modelA)).toEqual(["attrs.tenant_tier"]);

    act(() => root.unmount());
    expect(getModelCustomAttributes(modelA)).toBeNull();
  });
});
