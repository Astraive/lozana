// @vitest-environment jsdom

import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type * as MonacoType from "monaco-editor";
import { mapLqlDiagnosticsToMarkers, LQL_MARKER_OWNER } from "@/lib/lql/diagnostics";
import { discoverCustomAttributes } from "@/lib/lql/custom-attributes";

const editorHarness = vi.hoisted(() => ({
  setModelMarkers: vi.fn(),
  addCommand: vi.fn(),
  model: {
    uri: { toString: () => "inmemory://model/lql-test" },
  } as unknown as MonacoType.editor.ITextModel,
  monaco: null as unknown as typeof MonacoType,
  editor: null as unknown as MonacoType.editor.IStandaloneCodeEditor,
}));

vi.mock("@monaco-editor/react", () => ({
  default: function MockEditor({
    value,
    onChange,
    onMount,
    options,
  }: {
    value?: string;
    onChange?: (val: string) => void;
    onMount?: (
      editor: MonacoType.editor.IStandaloneCodeEditor,
      monaco: typeof MonacoType,
    ) => void;
    options?: { ariaLabel?: string };
  }) {
    useEffect(() => {
      if (editorHarness.editor && editorHarness.monaco) {
        onMount?.(editorHarness.editor, editorHarness.monaco);
      }
    }, [onMount]);
    return (
      <textarea
        aria-label={options?.ariaLabel ?? "LQL Query"}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));

vi.mock("@/stores/app.store", () => ({
  useAppStore: () => ({ theme: "dark" }),
}));

import * as completionProvider from "@/lib/lql/completion-provider";
import { LqlEditor } from "@/components/lql/LqlEditor";

describe("mapLqlDiagnosticsToMarkers", () => {
  it("maps primary_span byte offsets to exact 1-based line and column markers", () => {
    const query = 'from events\n| where status_code === 500';
    // Offset of "===" is 12 + 20 = 32..35
    const start = query.indexOf("===");
    const end = start + 3;

    const markers = mapLqlDiagnosticsToMarkers(query, [
      {
        code: "E001",
        severity: "error",
        message: "unexpected operator ===",
        primary_span: { start, end },
      },
    ]);

    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      startLineNumber: 2,
      startColumn: 21,
      endLineNumber: 2,
      endColumn: 24,
      message: "[E001] unexpected operator ===",
      source: "LQL",
      severity: 8,
    });
  });

  it("adjusts primary_span offsets when Explore injects a time range clause", () => {
    const editorQuery = 'from events | where bad == 1';
    const executedQuery = 'from events | where timestamp >= ago(1h) | where bad == 1';
    const start = executedQuery.indexOf("==");
    const end = start + 2;

    const markers = mapLqlDiagnosticsToMarkers(
      editorQuery,
      [
        {
          severity: "error",
          message: "use = instead of ==",
          primary_span: { start, end },
        },
      ],
      { executedQuery },
    );

    const expectedCol = editorQuery.indexOf("==") + 1;
    expect(markers[0]).toMatchObject({
      startLineNumber: 1,
      startColumn: expectedCol,
      endLineNumber: 1,
      endColumn: expectedCol + 2,
    });
  });
});

describe("discoverCustomAttributes", () => {
  it("extracts sorted unique attrs.* keys from event rows via flattenEventAttrs", () => {
    const rows = [
      {
        service: "checkout",
        attrs: {
          checkout_region: "us-east-1",
          http: { method: "POST", retries: 2 },
        },
      },
      {
        service: "payments",
        attrs: {
          checkout_region: "eu-west-1",
          tenant_id: "acme",
        },
      },
    ];

    expect(discoverCustomAttributes(rows)).toEqual([
      "attrs.checkout_region",
      "attrs.http.method",
      "attrs.http.retries",
      "attrs.tenant_id",
    ]);
  });
});

describe("LqlEditor inline diagnostic markers", () => {
  afterEach(() => {
    cleanup();
    editorHarness.setModelMarkers.mockClear();
    editorHarness.addCommand.mockClear();
  });

  it("renders inline Monaco markers from LqlDiagnostic and clears them on user edit or valid query", () => {
    editorHarness.monaco = {
      MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
      KeyMod: { CtrlCmd: 2048 },
      KeyCode: { Enter: 3 },
      languages: {
        register: vi.fn(),
        setMonarchTokensProvider: vi.fn(),
        setLanguageConfiguration: vi.fn(),
        registerDocumentFormattingEditProvider: vi.fn(),
        registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
      editor: {
        defineTheme: vi.fn(),
        setModelMarkers: editorHarness.setModelMarkers,
      },
    } as unknown as typeof MonacoType;

    editorHarness.editor = {
      getModel: () => editorHarness.model,
      addCommand: editorHarness.addCommand,
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    const query = "from events | where bad == 1";
    const diagnostics = [
      {
        code: "LQL001",
        severity: "error",
        message: "invalid comparison operator",
        primary_span: { start: 24, end: 26 },
      },
    ];

    const onChange = vi.fn();
    const { rerender } = render(
      <LqlEditor
        value={query}
        onChange={onChange}
        diagnostics={diagnostics}
        customAttributes={["attrs.checkout_region"]}
      />,
    );

    expect(editorHarness.setModelMarkers).toHaveBeenCalledWith(
      editorHarness.model,
      LQL_MARKER_OWNER,
      [
        expect.objectContaining({
          startLineNumber: 1,
          startColumn: 25,
          endLineNumber: 1,
          endColumn: 27,
          message: "[LQL001] invalid comparison operator",
        }),
      ],
    );

    // Editing clears markers immediately
    editorHarness.setModelMarkers.mockClear();
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: "from events | where bad = 1" },
    });
    expect(onChange).toHaveBeenCalledWith("from events | where bad = 1");
    expect(editorHarness.setModelMarkers).toHaveBeenCalledWith(
      editorHarness.model,
      LQL_MARKER_OWNER,
      [],
    );

    // Passing empty diagnostics (valid query run) also clears markers
    editorHarness.setModelMarkers.mockClear();
    rerender(
      <LqlEditor
        value="from events | where bad = 1"
        onChange={onChange}
        diagnostics={[]}
      />,
    );
    expect(editorHarness.setModelMarkers).toHaveBeenCalledWith(
      editorHarness.model,
      LQL_MARKER_OWNER,
      [],
    );
  });

  it("registers custom attributes strictly per-model and unregisters on model swap or unmount", () => {
    const registerSpy = vi.spyOn(completionProvider, "registerLqlModelCustomAttributes");
    const unregisterSpy = vi.spyOn(completionProvider, "unregisterLqlModelCustomAttributes");
    let modelChangeListener: (() => void) | undefined;
    let activeModelUri = "inmemory://model/scope-a";

    editorHarness.monaco = {
      MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
      KeyMod: { CtrlCmd: 2048 },
      KeyCode: { Enter: 3 },
      languages: {
        register: vi.fn(),
        setMonarchTokensProvider: vi.fn(),
        setLanguageConfiguration: vi.fn(),
        registerDocumentFormattingEditProvider: vi.fn(),
        registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
      editor: {
        defineTheme: vi.fn(),
        setModelMarkers: editorHarness.setModelMarkers,
      },
    } as unknown as typeof MonacoType;

    editorHarness.editor = {
      getModel: () => ({ uri: { toString: () => activeModelUri } }),
      addCommand: editorHarness.addCommand,
      onDidChangeModel: (listener: () => void) => {
        modelChangeListener = listener;
        return { dispose: vi.fn() };
      },
      onDidDispose: () => ({ dispose: vi.fn() }),
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    const { unmount } = render(
      <LqlEditor
        value="from events"
        onChange={() => {}}
        customAttributes={["attrs.checkout_region"]}
      />,
    );

    expect(registerSpy).toHaveBeenCalledWith("inmemory://model/scope-a", expect.any(Function));

    // Model swap unregisters the previous model URI and registers the new one
    activeModelUri = "inmemory://model/scope-b";
    modelChangeListener?.();
    expect(unregisterSpy).toHaveBeenCalledWith("inmemory://model/scope-a");
    expect(registerSpy).toHaveBeenCalledWith("inmemory://model/scope-b", expect.any(Function));

    unmount();
    expect(unregisterSpy).toHaveBeenCalledWith("inmemory://model/scope-b");

    registerSpy.mockRestore();
    unregisterSpy.mockRestore();
  });
});
