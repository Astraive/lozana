// @vitest-environment jsdom

import React, { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type * as MonacoType from "monaco-editor";

const toastSuccess = vi.fn();
const monacoMountHarness = vi.hoisted(() => ({
  editor: null as MonacoType.editor.IStandaloneCodeEditor | null,
  monaco: null as typeof MonacoType | null,
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: () => Promise.resolve([]),
    queryLqlEvents: () => Promise.resolve({ columns: [], rows: [], duration_ms: 0 }),
  };
});

vi.mock("@/lib/hooks", () => ({
  useCollectorSchema: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  }),
  useQueryEvents: () => ({
    data: { columns: [], rows: [], duration_ms: 0 },
    isLoading: false,
    isSuccess: false,
    isError: false,
    error: null,
  }),
  useInfiniteQueryEvents: () => ({
    data: { pages: [{ columns: [], rows: [], duration_ms: 0, has_more: false, truncated: false }], pageParams: [undefined] },
    isLoading: false,
    isFetching: false,
    isFetchingNextPage: false,
    isSuccess: false,
    isError: false,
    error: null,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: function MockMonacoEditor({
    value,
    onChange,
    onMount,
    options,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    onMount?: (
      editor: MonacoType.editor.IStandaloneCodeEditor,
      monaco: typeof MonacoType,
    ) => void;
    options?: { ariaLabel?: string };
  }) {
    useEffect(() => {
      if (monacoMountHarness.editor && monacoMountHarness.monaco) {
        onMount?.(monacoMountHarness.editor, monacoMountHarness.monaco);
      }
    }, [onMount]);
    return (
      <textarea
        aria-label={options?.ariaLabel ?? "LQL editor"}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
      />
    );
  },
}));

vi.mock("recharts", () => {
  const children = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  const empty = () => null;
  return {
    ResponsiveContainer: children,
    LineChart: children,
    AreaChart: children,
    BarChart: children,
    PieChart: children,
    Line: empty,
    Area: empty,
    Bar: empty,
    Pie: children,
    Cell: empty,
    XAxis: empty,
    YAxis: empty,
    CartesianGrid: empty,
    Tooltip: empty,
    Legend: empty,
    ReferenceLine: empty,
  };
});

import ExplorePage from "@/pages/explore";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import * as completionProvider from "@/lib/lql/completion-provider";
import { useAppStore } from "@/stores/app.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useQueryStore } from "@/stores/query.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";

const initialDashboardState = useDashboardStore.getState();

describe("ExplorePage Save Query flow", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Query 1",
          query: 'from events | where level = "error" | limit 25',
        },
      ],
      activeTabId: "tab-1",
      history: [],
    });
    toastSuccess.mockClear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
  });

  it("opens SaveQueryDialog pre-filled with active LQL, validates, saves to loza-saved-queries, and leaves dashboards untouched", () => {
    const panelsBefore = structuredClone(
      useDashboardStore.getState().getActiveDashboard()!.panels
    );

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Click 1: open Save Query dialog from top action bar
    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));

    const lqlInput = screen.getByLabelText("LQL Query") as HTMLTextAreaElement;
    expect(lqlInput.value).toBe('from events | where level = "error" | limit 25');

    // Submit button disabled when name is empty
    const submitButtons = screen.getAllByRole("button", { name: /^Save Query$/i });
    const submitBtn = submitButtons[submitButtons.length - 1] as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Fill name, description, tags
    fireEvent.change(screen.getByLabelText(/Query Name/i), {
      target: { value: "Recent Errors" },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: "Last 25 error events" },
    });
    fireEvent.change(screen.getByLabelText(/Tags/i), {
      target: { value: "errors, triage" },
    });
    expect(submitBtn.disabled).toBe(false);

    // Click 2: submit form
    fireEvent.click(submitBtn);

    const saved = useSavedQueriesStore.getState().queries;
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("Recent Errors");
    expect(saved[0].description).toBe("Last 25 error events");
    expect(saved[0].tags).toEqual(["errors", "triage"]);
    expect(saved[0].query).toBe('from events | where level = "error" | limit 25');

    // Persisted in localStorage under loza-saved-queries
    const raw = window.localStorage.getItem("loza-saved-queries");
    expect(raw).toContain("Recent Errors");

    // Confirmation toast emitted
    expect(toastSuccess).toHaveBeenCalledWith('Saved query "Recent Errors"');

    // Dashboard panels untouched
    expect(useDashboardStore.getState().getActiveDashboard()!.panels).toEqual(
      panelsBefore
    );
  });

  it("scopes SaveQueryDialog fallback discoveredAttributes to the active queryScopeRevision", () => {
    const registerSpy = vi.spyOn(completionProvider, "registerLqlModelCustomAttributes");
    const currentRevision = useAppStore.getState().queryScopeRevision;
    useQueryStore
      .getState()
      .setDiscoveredAttributes(["attrs.checkout_region"], currentRevision);

    monacoMountHarness.monaco = {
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
        setModelMarkers: vi.fn(),
      },
    } as unknown as typeof MonacoType;

    monacoMountHarness.editor = {
      getModel: () => ({ uri: { toString: () => "inmemory://model/save-dialog-scope" } }),
      addCommand: vi.fn(),
      onDidChangeModel: () => ({ dispose: vi.fn() }),
      onDidDispose: () => ({ dispose: vi.fn() }),
    } as unknown as MonacoType.editor.IStandaloneCodeEditor;

    try {
      render(
        <SaveQueryDialog
          open
          onOpenChange={() => {}}
          initialQuery="from events | limit 10"
        />
      );

      const registration = registerSpy.mock.calls.find(
        ([uri]) => uri === "inmemory://model/save-dialog-scope"
      );
      expect(registration).toBeDefined();
      const getter = registration![1];
      expect(getter()).toEqual(["attrs.checkout_region"]);

      // Advancing queryScopeRevision immediately suppresses stale scope attributes
      useAppStore.setState({ queryScopeRevision: currentRevision + 1 });
      expect(getter()).toEqual([]);
    } finally {
      monacoMountHarness.editor = null;
      monacoMountHarness.monaco = null;
      registerSpy.mockRestore();
      useAppStore.setState({ queryScopeRevision: currentRevision });
    }
  });
});
