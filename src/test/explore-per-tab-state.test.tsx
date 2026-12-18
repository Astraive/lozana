// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

const { queryLqlEventsMock, listDatabaseConnectionsMock } = vi.hoisted(() => ({
  queryLqlEventsMock: vi.fn(),
  listDatabaseConnectionsMock: vi.fn(),
}));

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    queryLqlEvents: queryLqlEventsMock,
    listDatabaseConnections: listDatabaseConnectionsMock,
  };
});

// Lightweight Monaco mock that fires onMount with a stub editor + monaco object
let lastRegisteredCompletionProvider: {
  provideCompletionItems: (model: unknown, position: unknown) => { suggestions: Array<{ label: string }> };
} | null = null;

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
    const mountedRef = React.useRef(false);
    React.useEffect(() => {
      if (mountedRef.current || !onMount) return;
      mountedRef.current = true;
      const stubEditor = {
        setValue: vi.fn(),
        addCommand: vi.fn(),
      };
      const stubMonaco = {
        KeyMod: { CtrlCmd: 2048 },
        KeyCode: { Enter: 3, KeyS: 49 },
        languages: {
          register: vi.fn(),
          setMonarchTokensProvider: vi.fn(),
          setLanguageConfiguration: vi.fn(),
          CompletionItemKind: {
            Snippet: 27,
            Keyword: 17,
            Operator: 11,
            Function: 1,
            Field: 3,
            Property: 9,
          },
          CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
          registerCompletionItemProvider: vi.fn((_id, provider) => {
            lastRegisteredCompletionProvider = provider;
            return { dispose: vi.fn() };
          }),
          registerHoverProvider: vi.fn(() => ({ dispose: vi.fn() })),
          registerDocumentFormattingEditProvider: vi.fn(() => ({ dispose: vi.fn() })),
        },
        editor: {
          defineTheme: vi.fn(),
        },
      };
      onMount(stubEditor, stubMonaco);
    }, [onMount]);

    return (
      <textarea
        aria-label="LQL Editor"
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  }
  return { default: MockMonacoEditor };
});

// Stub Recharts charts to avoid ResizeObserver issues in jsdom
vi.mock("@/components/charts/TimeSeriesChart", () => ({
  TimeSeriesChart: () => <div data-testid="timeseries-chart">TimeSeriesChart</div>,
}));
vi.mock("@/components/charts/BarChart", () => ({
  BarChart: () => <div data-testid="bar-chart">BarChart</div>,
}));
vi.mock("@/components/charts/PieChart", () => ({
  PieChart: () => <div data-testid="pie-chart">PieChart</div>,
}));

function resetStores() {
  useQueryStore.setState({
    tabs: [
      {
        id: "tab-1",
        title: "Error Rate",
        query: 'from events | where level = "error"',
        activeView: "table",
        isVisualMode: false,
      },
    ],
    activeTabId: "tab-1",
    history: [],
    tabExecution: {},
    tabVisualState: {},
  });
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState({
    dashboards: structuredClone(STARTER_PRESETS),
    activeDashboardId: STARTER_PRESETS[0].id,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  queryLqlEventsMock.mockReset();
  listDatabaseConnectionsMock.mockResolvedValue([]);
  resetStores();
});

afterEach(() => {
  cleanup();
});

describe("ExplorePage per-tab execution state, forced refresh, Save Query, and dynamic attrs", () => {
  it("isolates results, facets, view mode, and errors across tabs without refetching on switch", async () => {
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["timestamp", "service", "level", "event"],
        rows: [
          {
            event_id: "e-1",
            timestamp: "2026-01-01T00:00:00Z",
            service: "checkout-api",
            level: "error",
            event: "stripe_timeout",
            attrs: { tenant_tier: "enterprise" },
          },
        ],
        duration_ms: 42,
      })
      .mockResolvedValueOnce({
        columns: ["timestamp", "service", "level", "event"],
        rows: [
          {
            event_id: "e-2",
            timestamp: "2026-01-01T00:01:00Z",
            service: "payments-worker",
            level: "info",
            event: "ledger_settled",
            attrs: { payment_provider: "adyen" },
          },
          {
            event_id: "e-3",
            timestamp: "2026-01-01T00:02:00Z",
            service: "payments-worker",
            level: "info",
            event: "ledger_settled_2",
            attrs: { payment_provider: "adyen" },
          },
        ],
        duration_ms: 19,
      });

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    // Tab 1 auto-runs on initial mount
    await waitFor(() => {
      expect(screen.getByText("stripe_timeout")).toBeTruthy();
    });
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(1);

    // Switch Tab 1 to JSON view mode (first "JSON" button is the view switcher, second is Export JSON)
    fireEvent.click(screen.getAllByRole("button", { name: "JSON" })[0]);
    expect(useQueryStore.getState().tabs[0].activeView).toBe("json");

    // Create Tab 2 and run a different query
    fireEvent.click(screen.getByRole("button", { name: /New Tab/i }));
    const editor = screen.getByLabelText("LQL Editor");
    fireEvent.change(editor, { target: { value: 'from events | where service = "payments-worker"' } });
    fireEvent.click(screen.getByRole("button", { name: /Run LQL/i }));

    await waitFor(() => {
      expect(screen.getByText("ledger_settled")).toBeTruthy();
    });
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
    // Tab 2 is still in table view (not Tab 1's json view)
    expect(screen.queryByText("stripe_timeout")).toBeNull();

    // Switch back to Tab 1 — must restore Tab 1's results and JSON view WITHOUT refetching
    fireEvent.click(screen.getByRole("tab", { name: /Error Rate/i }));
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("virtualized-json-scroll")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^\[0\]/ }));
    expect(screen.getByText(/"stripe_timeout"/)).toBeTruthy();
    expect(screen.queryByText(/ledger_settled/)).toBeNull();

    // Switch back to Tab 2 — must restore Tab 2's results and Table view WITHOUT refetching
    fireEvent.click(screen.getByRole("tab", { name: /Query 2/i }));
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("ledger_settled")).toBeTruthy();
  });

  it("forces a fresh /lql/query request when Run LQL is clicked twice on an unchanged query", async () => {
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["event"],
        rows: [{ event_id: "1", event: "first_run" }],
        duration_ms: 15,
      })
      .mockResolvedValueOnce({
        columns: ["event"],
        rows: [
          { event_id: "1", event: "first_run" },
          { event_id: "2", event: "second_run" },
        ],
        duration_ms: 88,
      });

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("15ms")).toBeTruthy();
    });
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(1);

    // Click Run LQL again without changing the query text
    fireEvent.click(screen.getByRole("button", { name: /Run LQL/i }));

    await waitFor(() => {
      expect(screen.getByText("88ms")).toBeTruthy();
      expect(screen.getByText("second_run")).toBeTruthy();
    });
    expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
  });

  it("saves a query via Save Query dialog and Ctrl+S without mutating any dashboard panel", async () => {
    queryLqlEventsMock.mockResolvedValue({
      columns: ["event"],
      rows: [],
      duration_ms: 10,
    });

    const initialPanelCounts = useDashboardStore
      .getState()
      .dashboards.map((d) => d.panels.length);

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(1);
    });

    // Trigger Ctrl+S to open the Save Query dialog
    await act(async () => {
      fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    });

    const nameInput = screen.getByLabelText("Query Name") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Enterprise Checkout Errors" } });

    const submitButtons = screen.getAllByRole("button", { name: /^Save Query$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]!);

    const saved = useSavedQueriesStore.getState().queries;
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("Enterprise Checkout Errors");
    expect(saved[0].title).toBe("Enterprise Checkout Errors");
    expect(saved[0].query).toBe('from events | where level = "error"');
    expect(saved[0].viewMode).toBe("table");

    // Verify dashboards were NOT mutated
    const afterPanelCounts = useDashboardStore
      .getState()
      .dashboards.map((d) => d.panels.length);
    expect(afterPanelCounts).toEqual(initialPanelCounts);
  });

  it("supplies dynamic attrs.* autocomplete from the active tab's loaded events", async () => {
    queryLqlEventsMock.mockResolvedValueOnce({
      columns: ["event"],
      rows: [
        {
          event_id: "e1",
          event: "checkout_failed",
          attrs: {
            tenant_tier: "enterprise",
            region: "us-west-2",
            "unsafe|attr": "ignored",
          },
        },
      ],
      duration_ms: 12,
    });

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("checkout_failed")).toBeTruthy();
    });

    expect(lastRegisteredCompletionProvider).not.toBeNull();
    const line = "from events | where attrs.";
    const completion = lastRegisteredCompletionProvider!.provideCompletionItems(
      {
        getWordUntilPosition: () => ({
          word: "",
          startColumn: line.length + 1,
          endColumn: line.length + 1,
        }),
        getLineContent: () => line,
      },
      { lineNumber: 1, column: line.length + 1 }
    );

    const labels = completion.suggestions.map((s) => s.label);
    expect(labels).toContain("attrs.tenant_tier");
    expect(labels).toContain("attrs.region");
    expect(labels).not.toContain("attrs.unsafe|attr");
  });
});
