// @vitest-environment jsdom

import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as MonacoType from "monaco-editor";

type MountedEditorRecord = {
  ariaLabel: string;
  model: MonacoType.editor.ITextModel;
  editor: MonacoType.editor.IStandaloneCodeEditor;
};

const harness = vi.hoisted(() => {
  let nextModelId = 1;
  let capturedProvider: MonacoType.languages.CompletionItemProvider | null = null;
  const mountedEditors: MountedEditorRecord[] = [];
  const getCollectorSchemaMock = vi.fn();
  const queryLqlEventsMock = vi.fn();
  const listDatabaseConnectionsMock = vi.fn();

  const createMonaco = (): typeof MonacoType =>
    ({
      MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
      KeyMod: { CtrlCmd: 2048, WinCtrl: 256 },
      KeyCode: { Enter: 3, KeyM: 43 },
      languages: {
        CompletionItemKind: {
          Keyword: 17,
          Field: 3,
          Property: 9,
          Function: 1,
          Operator: 11,
          Snippet: 27,
          Class: 5,
        },
        CompletionItemInsertTextRule: {
          InsertAsSnippet: 4,
        },
        register: vi.fn(),
        setMonarchTokensProvider: vi.fn(),
        setLanguageConfiguration: vi.fn(),
        registerDocumentFormattingEditProvider: vi.fn(),
        registerCompletionItemProvider: vi.fn(
          (_lang: string, provider: MonacoType.languages.CompletionItemProvider) => {
            capturedProvider = provider;
            return { dispose: vi.fn() };
          },
        ),
        registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
      },
      editor: {
        defineTheme: vi.fn(),
        setModelMarkers: vi.fn(),
      },
    }) as unknown as typeof MonacoType;

  const monaco = createMonaco();

  return {
    monaco,
    mountedEditors,
    getCollectorSchemaMock,
    queryLqlEventsMock,
    listDatabaseConnectionsMock,
    getProvider: () => capturedProvider,
    allocateModel: (ariaLabel: string): MountedEditorRecord => {
      const id = nextModelId++;
      const queryPrefix = "from events | where attrs.";
      const model = {
        uri: { toString: () => `inmemory://model/surface-${id}` },
        getValueInRange: () => queryPrefix,
        getLineContent: () => queryPrefix,
        getWordUntilPosition: () => ({
          word: "",
          startColumn: queryPrefix.length + 1,
          endColumn: queryPrefix.length + 1,
        }),
        getWordAtPosition: () => ({
          word: "",
          startColumn: queryPrefix.length + 1,
          endColumn: queryPrefix.length + 1,
        }),
        onWillDispose: () => ({ dispose: vi.fn() }),
      } as unknown as MonacoType.editor.ITextModel;

      let value = "";
      const editor = {
        getModel: () => model,
        getValue: () => value,
        setValue: (next: string) => {
          value = next;
        },
        addCommand: vi.fn(),
        updateOptions: vi.fn(),
        getDomNode: () => null,
        onDidChangeModel: () => ({ dispose: vi.fn() }),
        onDidDispose: () => ({ dispose: vi.fn() }),
        onDidBlurEditorText: () => ({ dispose: vi.fn() }),
        onDidChangeConfiguration: () => ({ dispose: vi.fn() }),
      } as unknown as MonacoType.editor.IStandaloneCodeEditor;

      const record: MountedEditorRecord = { ariaLabel, model, editor };
      mountedEditors.push(record);
      return record;
    },
    reset: () => {
      mountedEditors.length = 0;
      getCollectorSchemaMock.mockReset();
      queryLqlEventsMock.mockReset();
      listDatabaseConnectionsMock.mockReset();
    },
  };
});

vi.mock("@monaco-editor/react", () => ({
  default: function MockMonacoEditor({
    value,
    onChange,
    beforeMount,
    onMount,
    options,
  }: {
    value?: string;
    onChange?: (val: string) => void;
    beforeMount?: (monaco: typeof MonacoType) => void;
    onMount?: (
      editor: MonacoType.editor.IStandaloneCodeEditor,
      monaco: typeof MonacoType,
    ) => void;
    options?: { ariaLabel?: string };
  }) {
    const ariaLabel = options?.ariaLabel ?? "LQL Query";
    const mountedRef = useRef(false);
    const beforeMountRef = useRef(beforeMount);
    const onMountRef = useRef(onMount);
    beforeMountRef.current = beforeMount;
    onMountRef.current = onMount;

    useEffect(() => {
      if (mountedRef.current) return;
      mountedRef.current = true;
      beforeMountRef.current?.(harness.monaco);
      const record = harness.allocateModel(ariaLabel);
      onMountRef.current?.(record.editor, harness.monaco);
    }, [ariaLabel]);

    return (
      <textarea
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));

vi.mock("@/lib/api/collector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/collector")>();
  return {
    ...actual,
    getCollectorSchema: (...args: unknown[]) => harness.getCollectorSchemaMock(...args),
  };
});

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    queryLqlEvents: (...args: unknown[]) => harness.queryLqlEventsMock(...args),
    listDatabaseConnections: (...args: unknown[]) => harness.listDatabaseConnectionsMock(...args),
  };
});

vi.mock("@/components/panels/PanelRenderer", () => ({
  PanelRenderer: () => <div data-testid="mock-panel-preview" />,
}));

import ExplorePage from "@/pages/explore";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import { PanelEditorModal } from "@/components/dashboard/PanelEditorModal";
import { LqlEditor } from "@/components/lql/LqlEditor";
import { getModelCustomAttributes } from "@/lib/lql/completion-scope";
import { useAppStore } from "@/stores/app.store";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import type { Panel } from "@/types/dashboard";

const SAMPLE_PANEL: Panel = {
  id: "panel-1",
  title: "Latency Panel",
  type: "timeseries",
  query: "from events | limit 100",
  position: { x: 0, y: 0, w: 6, h: 4 },
};

async function getCompletionLabelsForModel(model: MonacoType.editor.ITextModel): Promise<string[]> {
  const provider = harness.getProvider();
  expect(provider).not.toBeNull();
  const queryPrefix = "from events | where attrs.";
  const position = { lineNumber: 1, column: queryPrefix.length + 1 } as MonacoType.Position;
  const result = await provider!.provideCompletionItems(
    model,
    position,
    {} as MonacoType.languages.CompletionContext,
    {} as MonacoType.CancellationToken,
  );
  return (result?.suggestions ?? []).map((item) => String(item.label));
}

describe("Connection-scoped schema cache & per-editor isolation across Explore, Visual Builder, Saved Queries, and Panel Editor", () => {
  const originalConnection = useAppStore.getState().activeDatabaseConnection;

  beforeEach(() => {
    harness.reset();
    harness.listDatabaseConnectionsMock.mockResolvedValue([
      { name: "conn-alpha", backend: "duckdb" },
      { name: "conn-beta", backend: "clickhouse" },
    ]);
    harness.getCollectorSchemaMock.mockImplementation(async (connection?: string) => {
      if (connection === "conn-alpha") {
        return {
          canonical_fields: [],
          custom_attributes: ["attrs.alpha_schema_attr"],
        };
      }
      if (connection === "conn-beta") {
        return {
          canonical_fields: [],
          custom_attributes: ["attrs.beta_schema_attr"],
        };
      }
      return { canonical_fields: [], custom_attributes: [] };
    });
    harness.queryLqlEventsMock.mockImplementation(
      async (
        _query: string,
        _params: unknown,
        _limit: number,
        connection?: string,
      ) => {
        if (connection === "conn-alpha") {
          return {
            columns: ["timestamp", "service", "level", "attrs"],
            rows: [
              {
                timestamp: "2026-12-18T12:00:00Z",
                service: "alpha-svc",
                level: "info",
                attrs: { alpha_row_attr: "a1" },
              },
            ],
            duration_ms: 12,
          };
        }
        if (connection === "conn-beta") {
          return {
            columns: ["timestamp", "service", "level", "attrs"],
            rows: [
              {
                timestamp: "2026-12-18T12:05:00Z",
                service: "beta-svc",
                level: "info",
                attrs: { beta_row_attr: "b1" },
              },
            ],
            duration_ms: 15,
          };
        }
        return { columns: [], rows: [], duration_ms: 5 };
      },
    );

    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      cachedAttributes: [],
      cachedAttributesRevision: null,
      discoveredAttributes: [],
      discoveredAttributesRevision: null,
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
    });
  });

  afterEach(() => {
    cleanup();
    useAppStore.getState().setActiveDatabaseConnection(originalConnection);
  });

  it("isolates schema and row attributes across two test connections in Explore, Visual Builder, Saved Queries, and Panel Editor without leaking to unscoped editors", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    act(() => {
      useAppStore.getState().setActiveDatabaseConnection("conn-alpha");
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
          <SaveQueryDialog open onOpenChange={() => {}} initialQuery="from events | limit 10" />
          <PanelEditorModal
            panel={SAMPLE_PANEL}
            open
            onOpenChange={() => {}}
            onSave={() => {}}
          />
          <LqlEditor value="from events" ariaLabel="Unscoped LQL Editor" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Wait for Connection A schema + query rows to populate Explore & shared scope attributes
    await waitFor(() => {
      expect(harness.getCollectorSchemaMock).toHaveBeenCalledWith(
        "conn-alpha",
        expect.any(AbortSignal),
      );
      expect(useQueryStore.getState().discoveredAttributes).toEqual([
        "attrs.alpha_row_attr",
        "attrs.alpha_schema_attr",
      ]);
    });

    const exploreEditor = harness.mountedEditors.find((e) => e.ariaLabel === "LQL query editor");
    const saveDialogEditor = harness.mountedEditors.find((e) => e.ariaLabel === "LQL Query");
    const panelEditor = harness.mountedEditors.find(
      (e) => e.ariaLabel === "Panel LQL query editor",
    );
    const unscopedEditor = harness.mountedEditors.find(
      (e) => e.ariaLabel === "Unscoped LQL Editor",
    );

    expect(exploreEditor).toBeDefined();
    expect(saveDialogEditor).toBeDefined();
    expect(panelEditor).toBeDefined();
    expect(unscopedEditor).toBeDefined();

    // Connection A completions across Explore, SaveQueryDialog, and PanelEditorModal
    expect(await getCompletionLabelsForModel(exploreEditor!.model)).toEqual([
      "attrs.alpha_row_attr",
      "attrs.alpha_schema_attr",
    ]);
    expect(await getCompletionLabelsForModel(saveDialogEditor!.model)).toEqual([
      "attrs.alpha_row_attr",
      "attrs.alpha_schema_attr",
    ]);
    expect(await getCompletionLabelsForModel(panelEditor!.model)).toEqual([
      "attrs.alpha_row_attr",
      "attrs.alpha_schema_attr",
    ]);
    // Per-editor scope isolation: unscoped editor never receives another editor's attributes
    expect(getModelCustomAttributes(unscopedEditor!.model)).toBeNull();
    expect(await getCompletionLabelsForModel(unscopedEditor!.model)).toEqual([]);

    // Switch to Visual Builder on Connection A and verify alpha attributes appear in field dropdowns
    fireEvent.click(screen.getByRole("button", { name: "Visual Builder", hidden: true }));
    const alphaSortSelect = screen.getByLabelText("Sort by:");
    expect(alphaSortSelect.textContent).toContain("attrs.alpha_schema_attr");
    expect(alphaSortSelect.textContent).toContain("attrs.alpha_row_attr");
    expect(alphaSortSelect.textContent).not.toContain("attrs.beta_schema_attr");

    // Return to Monaco mode before switching connections
    fireEvent.click(screen.getByRole("button", { name: "Monaco Mode", hidden: true }));

    // Switch to Connection B
    act(() => {
      useAppStore.getState().setActiveDatabaseConnection("conn-beta");
    });

    // Wait for Connection B schema + query rows to populate
    await waitFor(() => {
      expect(harness.getCollectorSchemaMock).toHaveBeenCalledWith(
        "conn-beta",
        expect.any(AbortSignal),
      );
      expect(useQueryStore.getState().discoveredAttributes).toEqual([
        "attrs.beta_row_attr",
        "attrs.beta_schema_attr",
      ]);
    });

    const latestExploreEditor = [...harness.mountedEditors]
      .reverse()
      .find((e) => e.ariaLabel === "LQL query editor");
    expect(latestExploreEditor).toBeDefined();

    // Connection B completions across Explore, SaveQueryDialog, and PanelEditorModal — zero alpha bleed
    expect(await getCompletionLabelsForModel(latestExploreEditor!.model)).toEqual([
      "attrs.beta_row_attr",
      "attrs.beta_schema_attr",
    ]);
    expect(await getCompletionLabelsForModel(saveDialogEditor!.model)).toEqual([
      "attrs.beta_row_attr",
      "attrs.beta_schema_attr",
    ]);
    expect(await getCompletionLabelsForModel(panelEditor!.model)).toEqual([
      "attrs.beta_row_attr",
      "attrs.beta_schema_attr",
    ]);
    expect(await getCompletionLabelsForModel(unscopedEditor!.model)).toEqual([]);

    // Switch to Visual Builder on Connection B and verify beta attributes appear with zero alpha bleed
    fireEvent.click(screen.getByRole("button", { name: "Visual Builder", hidden: true }));
    const betaSortSelect = screen.getByLabelText("Sort by:");
    expect(betaSortSelect.textContent).toContain("attrs.beta_schema_attr");
    expect(betaSortSelect.textContent).toContain("attrs.beta_row_attr");
    expect(betaSortSelect.textContent).not.toContain("attrs.alpha_schema_attr");
    expect(betaSortSelect.textContent).not.toContain("attrs.alpha_row_attr");

    // Unmounting cleans up per-model scope registrations
    unmount();
    expect(getModelCustomAttributes(saveDialogEditor!.model)).toBeNull();
    expect(getModelCustomAttributes(panelEditor!.model)).toBeNull();
  });
});
