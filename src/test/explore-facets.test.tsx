// @vitest-environment jsdom
import { memo, useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const {
  mockQueryLqlEvents,
  mockToastSuccess,
  mockToastError,
  monacoHandlers,
  renderCounts,
} = vi.hoisted(() => ({
  mockQueryLqlEvents: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  monacoHandlers: {
    ctrlEnter: null as (() => void) | null,
    blur: null as (() => void) | null,
  },
  renderCounts: {
    grid: 0,
    facets: 0,
  },
}));

vi.mock("@monaco-editor/react", () => {
  function MockMonacoEditor({
    value,
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (val: string) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) {
    const mountedRef = useRef(false);
    useEffect(() => {
      if (mountedRef.current) return;
      mountedRef.current = true;
      onMount?.(
        {
          getValue: () => value ?? "",
          setValue: () => {},
          addCommand: (keybinding: number, handler: () => void) => {
            if (keybinding === (2048 | 3)) {
              monacoHandlers.ctrlEnter = handler;
            }
          },
          onDidBlurEditorWidget: (handler: () => void) => {
            monacoHandlers.blur = handler;
            return { dispose: () => {} };
          },
        },
        {
          KeyMod: { CtrlCmd: 2048, WinCtrl: 256 },
          KeyCode: { Enter: 3, KeyM: 43 },
          languages: {
            getLanguages: () => [],
            register: () => {},
            setMonarchTokensProvider: () => {},
            setLanguageConfiguration: () => {},
            registerCompletionItemProvider: () => ({ dispose: () => {} }),
            registerHoverProvider: () => ({ dispose: () => {} }),
            registerDocumentFormattingEditProvider: () => ({ dispose: () => {} }),
          },
          editor: {
            defineTheme: () => {},
          },
        },
      );
    }, [onMount, value]);
    return (
      <textarea
        data-testid="mock-monaco"
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  }
  return { default: MockMonacoEditor };
});

vi.mock("@/components/explorer/EventDataGrid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/explorer/EventDataGrid")>();
  const TrackedGrid = memo((props: Parameters<typeof actual.EventDataGrid>[0]) => {
    renderCounts.grid += 1;
    return <actual.EventDataGrid {...props} />;
  });
  return { ...actual, EventDataGrid: TrackedGrid };
});

vi.mock("@/components/explorer/FacetSidebar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/explorer/FacetSidebar")>();
  const TrackedFacets = memo((props: Parameters<typeof actual.FacetSidebar>[0]) => {
    renderCounts.facets += 1;
    return <actual.FacetSidebar {...props} />;
  });
  return { ...actual, FacetSidebar: TrackedFacets };
});

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    queryLqlEvents: (...args: unknown[]) => mockQueryLqlEvents(...args),
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
    checkLqlQuery: vi.fn().mockResolvedValue({ ok: true, diagnostics: [] }),
  };
});

vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useCollectorSchema: () => ({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
    }),
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
  },
}));

import ExplorePage from "@/pages/explore";
import { flushQueryStorePersistence, useQueryStore } from "@/stores/query.store";

const SAMPLE_ROWS = [
  {
    event_id: "evt-1",
    timestamp: "2025-05-12T14:22:18.412Z",
    service: "checkout",
    level: "error",
    event: "http.request",
    attrs: {
      region: "us-east",
      http: { host: "api.loza.dev" },
    },
  },
];

describe("ExplorePage instant facet execution", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
    });
    mockQueryLqlEvents.mockResolvedValue({
      rows: SAMPLE_ROWS,
      columns: ["timestamp", "service", "level", "event"],
      duration_ms: 18,
      has_more: false,
      truncated: false,
    });
  });

  it("rewrites where before limit 100, executes immediately, and supports one-click chip removal", async () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("checkout").length).toBeGreaterThan(0);
    });

    // Click include (+) on service = checkout
    const checkoutRow = screen.getAllByText("checkout")[0].closest("div");
    const includeBtn = checkoutRow?.querySelector('button[title="Filter include"]');
    expect(includeBtn).toBeTruthy();
    fireEvent.click(includeBtn!);

    const expectedQuery = 'from events | where service = "checkout" | limit 100';
    expect(useQueryStore.getState().getActiveQuery()).toBe(expectedQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout" | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Active filter chip should be visible
    const chipStrip = screen.getByTestId("active-query-chips");
    expect(chipStrip.textContent).toContain("service = checkout");

    // Removing the chip restores the query without the filter and re-executes immediately
    const removeChipBtn = screen.getByRole("button", { name: /Remove service = checkout/i });
    fireEvent.click(removeChipBtn);

    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 100");
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | limit 100",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });
  });

  it("replaces an active summarize stage on Group by and restores the prior query via Undo", async () => {
    const initialAggQuery = "from events | summarize count() by level | sort level asc | limit 50";
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: initialAggQuery, isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
    });

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Group by service")).toBeTruthy();
    });

    // Click Group by on service
    const groupByServiceBtn = screen.getByTitle("Group by service");
    fireEvent.click(groupByServiceBtn);

    const replacedQuery = "from events | summarize count() by service | limit 50";
    expect(useQueryStore.getState().getActiveQuery()).toBe(replacedQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | summarize count() by service | limit 50",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Toast should offer an Undo action that restores the previous query
    expect(mockToastSuccess).toHaveBeenCalled();
    const toastCall = mockToastSuccess.mock.calls.at(-1);
    const toastOptions = toastCall?.[1] as { action?: { label: string; onClick: () => void } };
    expect(toastOptions?.action?.label).toBe("Undo");

    act(() => {
      toastOptions.action!.onClick();
    });
    expect(useQueryStore.getState().getActiveQuery()).toBe(initialAggQuery);
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | summarize count() by level | sort level asc | limit 50",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });
  });

  it("isolates keystrokes from EventDataGrid and FacetSidebar and flushes drafts on blur, Run LQL, Ctrl+Enter, tab switch, Visual Builder, and Save Query", async () => {
    monacoHandlers.ctrlEnter = null;
    monacoHandlers.blur = null;

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("checkout").length).toBeGreaterThan(0);
    });

    const editor = screen.getByTestId("mock-monaco") as HTMLTextAreaElement;
    renderCounts.grid = 0;
    renderCounts.facets = 0;

    // Typing updates local draft without mutating store or re-rendering grid/facets
    fireEvent.change(editor, { target: { value: "from events | where level = \"error\"" } });
    fireEvent.change(editor, { target: { value: "from events | where level = \"error\" | limit 25" } });

    expect(editor.value).toBe('from events | where level = "error" | limit 25');
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 100");
    expect(renderCounts.grid).toBe(0);
    expect(renderCounts.facets).toBe(0);

    // Blur flushes draft to store
    fireEvent.blur(editor);
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where level = "error" | limit 25',
    );

    // Run LQL flushes new draft and executes it
    fireEvent.change(editor, { target: { value: "from events | limit 42" } });
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where level = "error" | limit 25',
    );
    fireEvent.click(screen.getByRole("button", { name: /Run LQL/i }));
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 42");
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | limit 42",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Ctrl+Enter flushes draft and executes it
    fireEvent.change(editor, { target: { value: "from events | limit 77" } });
    expect(monacoHandlers.ctrlEnter).toBeTypeOf("function");
    act(() => {
      monacoHandlers.ctrlEnter?.();
    });
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 77");
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | limit 77",
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Tab switch flushes pending draft before switching away and restores it when switching back
    fireEvent.change(editor, { target: { value: "from events | limit 88" } });
    fireEvent.click(screen.getByRole("button", { name: /New Tab/i }));
    expect(useQueryStore.getState().tabs[0]?.query).toBe("from events | limit 88");
    fireEvent.click(screen.getByText("Query 1"));
    expect((screen.getByTestId("mock-monaco") as HTMLTextAreaElement).value).toBe(
      "from events | limit 88",
    );

    // Save Query flushes pending draft before opening SaveQueryDialog
    fireEvent.change(screen.getByTestId("mock-monaco"), {
      target: { value: "from events | limit 99" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 99");
    const editors = screen.getAllByTestId("mock-monaco") as HTMLTextAreaElement[];
    expect(editors.length).toBeGreaterThanOrEqual(2);
    expect(editors[editors.length - 1]?.value).toBe("from events | limit 99");
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));

    // Visual Builder flushes pending draft before switching modes
    fireEvent.change(screen.getByTestId("mock-monaco"), {
      target: { value: 'from events | where service = "billing" | limit 15' },
    });
    fireEvent.click(screen.getByRole("button", { name: /Visual Builder/i }));
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "billing" | limit 15',
    );
  });

  it("preserves focused draft edits across page reload (pagehide/beforeunload) and unmount", async () => {
    window.localStorage.removeItem("loza-query-store");

    const queryClient = new QueryClient();
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const editor = screen.getByTestId("mock-monaco") as HTMLTextAreaElement;
    editor.focus();
    renderCounts.grid = 0;
    renderCounts.facets = 0;

    // Edit while editor retains focus (no blur, no Run LQL)
    const unsavedDraft = 'from events | where service = "payments" | limit 33';
    fireEvent.change(editor, { target: { value: unsavedDraft } });
    expect(useQueryStore.getState().getActiveQuery()).toBe("from events | limit 100");
    expect(renderCounts.grid).toBe(0);
    expect(renderCounts.facets).toBe(0);

    // Simulate reload while editor still has focus (pagehide flushes draft + localStorage immediately)
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(useQueryStore.getState().getActiveQuery()).toBe(unsavedDraft);
    const persistedRaw = window.localStorage.getItem("loza-query-store");
    expect(persistedRaw).toBeTruthy();
    expect(persistedRaw).toContain('where service = \\"payments\\" | limit 33');

    // Simulate full reload: unmount, wipe in-memory store without shadowing localStorage, rehydrate, remount
    unmount();
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
    });
    flushQueryStorePersistence();
    window.localStorage.setItem("loza-query-store", persistedRaw!);
    await act(async () => {
      await useQueryStore.persist.rehydrate();
    });

    const remounted = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const reloadedEditor = screen.getByTestId("mock-monaco") as HTMLTextAreaElement;
    expect(reloadedEditor.value).toBe(unsavedDraft);

    // Also verify beforeunload flushes focused draft immediately to localStorage
    const beforeUnloadDraft = 'from events | where level = "fatal" | limit 12';
    reloadedEditor.focus();
    fireEvent.change(reloadedEditor, { target: { value: beforeUnloadDraft } });
    expect(useQueryStore.getState().getActiveQuery()).toBe(unsavedDraft);
    act(() => {
      window.dispatchEvent(new Event("beforeunload"));
    });
    expect(useQueryStore.getState().getActiveQuery()).toBe(beforeUnloadDraft);
    expect(window.localStorage.getItem("loza-query-store")).toContain(
      'where level = \\"fatal\\" | limit 12',
    );

    // Verify visibilitychange (hidden) flushes focused draft immediately to localStorage
    const hiddenDraft = 'from events | where level = "warn" | limit 19';
    fireEvent.change(reloadedEditor, { target: { value: hiddenDraft } });
    expect(useQueryStore.getState().getActiveQuery()).toBe(beforeUnloadDraft);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    try {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
    }
    expect(useQueryStore.getState().getActiveQuery()).toBe(hiddenDraft);
    expect(window.localStorage.getItem("loza-query-store")).toContain(
      'where level = \\"warn\\" | limit 19',
    );

    // Verify SPA navigation (unmount while focused) also preserves draft in store
    const unmountDraft = "from events | limit 55";
    fireEvent.change(reloadedEditor, { target: { value: unmountDraft } });
    expect(useQueryStore.getState().getActiveQuery()).toBe(hiddenDraft);
    remounted.unmount();
    expect(useQueryStore.getState().getActiveQuery()).toBe(unmountDraft);
  });

  it("uses action names without a pressed state when switching editor modes", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const openBuilder = screen.getByRole("button", { name: "Visual Builder" });
    expect(openBuilder.getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(openBuilder);

    const returnToMonaco = screen.getByRole("button", { name: "Monaco Mode" });
    expect(returnToMonaco.getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(returnToMonaco);
    expect(screen.getByRole("button", { name: "Visual Builder" })).toBeTruthy();
  });

  it("reports the active result view through each button's pressed state only", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const resultViews = screen.getByRole("group", { name: "Result view" });
    const table = within(resultViews).getByRole("button", { name: "Table" });
    const json = within(resultViews).getByRole("button", { name: "JSON" });
    expect(table.getAttribute("aria-pressed")).toBe("true");
    expect(json.getAttribute("aria-pressed")).toBe("false");
    expect(table.getAttribute("aria-selected")).toBeNull();
    expect(json.getAttribute("aria-selected")).toBeNull();
    fireEvent.click(json);
    expect(table.getAttribute("aria-pressed")).toBe("false");
    expect(json.getAttribute("aria-pressed")).toBe("true");
  });
});
