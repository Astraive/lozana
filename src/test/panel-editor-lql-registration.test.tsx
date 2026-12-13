// @vitest-environment jsdom
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import type * as MonacoType from "monaco-editor";
import type { Panel } from "@/types/dashboard";

const monacoMocks = vi.hoisted(() => ({
  monaco: null as unknown as typeof MonacoType,
  editor: {} as MonacoType.editor.IStandaloneCodeEditor,
}));

vi.mock("@monaco-editor/react", () => ({
  default: function MockEditor({
    onMount,
  }: {
    onMount?: (
      editor: MonacoType.editor.IStandaloneCodeEditor,
      monaco: typeof MonacoType
    ) => void;
  }) {
    useEffect(() => {
      onMount?.(monacoMocks.editor, monacoMocks.monaco);
    }, [onMount]);
    return <div data-testid="mock-monaco-editor" />;
  },
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/stores/app.store", () => ({
  useAppStore: () => ({ theme: "dark" }),
}));

vi.mock("@/components/panels/PanelRenderer", () => ({
  PanelRenderer: () => <div data-testid="mock-panel-preview" />,
}));

describe("PanelEditorModal LQL Monaco registration", () => {
  it("registers LQL language and completion/hover providers via onMount on a fresh Monaco instance", async () => {
    vi.resetModules();

    const register = vi.fn();
    const setMonarchTokensProvider = vi.fn();
    const setLanguageConfiguration = vi.fn();
    const registerCompletionItemProvider = vi.fn(() => ({ dispose: vi.fn() }));
    const registerHoverProvider = vi.fn(() => ({ dispose: vi.fn() }));
    const defineTheme = vi.fn();

    monacoMocks.monaco = {
      languages: {
        register,
        setMonarchTokensProvider,
        setLanguageConfiguration,
        registerCompletionItemProvider,
        registerHoverProvider,
      },
      editor: {
        defineTheme,
      },
    } as unknown as typeof MonacoType;

    const { PanelEditorModal } = await import("@/components/dashboard/PanelEditorModal");

    const panel: Panel = {
      id: "panel-1",
      title: "Error Rate",
      type: "timeseries",
      query: 'from events | where level = "error" | summarize count() by bin(timestamp, 5m)',
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    render(
      <PanelEditorModal panel={panel} open onOpenChange={() => {}} onSave={() => {}} />
    );

    expect(register).toHaveBeenCalledWith({ id: "lql" });
    expect(setMonarchTokensProvider).toHaveBeenCalledOnce();
    expect(setLanguageConfiguration).toHaveBeenCalledOnce();
    expect(defineTheme).toHaveBeenCalledWith("lozana-dark", expect.any(Object));
    expect(defineTheme).toHaveBeenCalledWith("lozana-light", expect.any(Object));
    expect(registerCompletionItemProvider).toHaveBeenCalledOnce();
    expect(registerHoverProvider).toHaveBeenCalledOnce();
  });
});
