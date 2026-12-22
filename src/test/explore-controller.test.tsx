// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { QueryResult } from "@/types/event";

const { queryLqlEventsMock, listDatabaseConnectionsMock, toastMock } = vi.hoisted(() => ({
  queryLqlEventsMock: vi.fn(),
  listDatabaseConnectionsMock: vi.fn(),
  toastMock: {
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/api/events", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/events")>("@/lib/api/events");
  return {
    ...actual,
    queryLqlEvents: queryLqlEventsMock,
    listDatabaseConnections: listDatabaseConnectionsMock,
  };
});

vi.mock("sonner", () => ({
  toast: toastMock,
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (val: string) => void;
  }) => (
    <textarea
      aria-label="LQL Editor"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

import ExplorePage from "@/pages/explore";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";

function renderExplore(initialUrl = "/explore") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        retryDelay: 0,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queryLqlEventsMock.mockReset();
  listDatabaseConnectionsMock.mockReset();
  listDatabaseConnectionsMock.mockResolvedValue([]);
  toastMock.success.mockReset();
  toastMock.info.mockReset();
  toastMock.error.mockReset();
  useAppStore.setState({
    activeDatabaseConnection: "",
    queryScopeRevision: 0,
    connectionStateRevision: 0,
    timeRange: { type: "relative", preset: "1h" },
  });
  useQueryStore.setState({
    tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100" }],
    activeTabId: "tab-1",
    history: [],
    tabRuntimes: {},
    tabGenerations: {},
    tabExecution: {},
    tabVisualState: {},
    cachedAttributes: [],
  });
});

afterEach(() => {
  cleanup();
});

describe("Explore unified query controller & UI regressions", () => {
  it("syncs EventDataGrid columns on aggregate summarize schema change while preserving same-schema toggles", () => {
    const rawRows = [
      {
        event_id: "evt-1",
        timestamp: "2026-12-11T10:00:00Z",
        service: "checkout-api",
        level: "info",
        duration_ms: 42,
      },
    ];
    const aggRows = [
      { service: "checkout-api", event_count: 1420, p95_duration_ms: 248 },
      { service: "auth-service", event_count: 980, p95_duration_ms: 112 },
    ];

    const { rerender } = render(
      <EventDataGrid
        events={rawRows}
        columns={["timestamp", "service", "level", "duration_ms"]}
        onSelectEvent={() => {}}
      />,
    );

    expect(screen.getByText("timestamp")).toBeTruthy();

    rerender(
      <EventDataGrid
        events={aggRows}
        columns={["service", "event_count", "p95_duration_ms"]}
        onSelectEvent={() => {}}
      />,
    );

    expect(screen.getByText("service")).toBeTruthy();
    expect(screen.getByText("event_count")).toBeTruthy();
    expect(screen.getByText("p95_duration_ms")).toBeTruthy();
    expect(screen.getByText("Aggregate")).toBeTruthy();
    expect(screen.getByText("Columns (3 of 3)")).toBeTruthy();
  });

  it("refetches live POST /lql/query when Run LQL is clicked on an unchanged query and disables Run LQL while fetching", async () => {
    let resolveSecond!: (val: QueryResult) => void;
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["service", "event_count", "p95_duration_ms"],
        rows: [{ service: "checkout-api", event_count: 10, p95_duration_ms: 120 }],
        duration_ms: 14,
      })
      .mockImplementationOnce(
        () =>
          new Promise<QueryResult>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    renderExplore();

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText("1 rows").length).toBeGreaterThan(0);
    });

    const runButton = screen.getByRole("button", { name: /Run LQL/i });
    fireEvent.click(runButton);

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      const runningBtn = screen.getByRole("button", { name: /Running/i }) as HTMLButtonElement;
      expect(runningBtn.disabled).toBe(true);
    });

    resolveSecond({
      columns: ["service", "event_count", "p95_duration_ms"],
      rows: [
        { service: "checkout-api", event_count: 12, p95_duration_ms: 135 },
        { service: "auth-service", event_count: 7, p95_duration_ms: 90 },
      ],
      duration_ms: 18,
    });

    await waitFor(() => {
      expect(screen.getAllByText("2 rows").length).toBeGreaterThan(0);
    });
  });

  it("inserts facet filter and group-by stages before limit 100 and executes immediately", async () => {
    queryLqlEventsMock.mockResolvedValue({
      columns: ["event_id", "timestamp", "service", "level"],
      rows: [
        { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "error" },
      ],
      duration_ms: 11,
    });

    renderExplore();

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(1);
    });

    const includeButtons = await screen.findAllByTitle("Filter include");
    fireEvent.click(includeButtons[0]);

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      expect(queryLqlEventsMock).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout-api" | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
      expect(useQueryStore.getState().getActiveQuery()).toBe(
        'from events | where service = "checkout-api" | limit 100',
      );
    });

    const groupByBtn = await screen.findByTitle("Group by service");
    fireEvent.click(groupByBtn);

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(3);
      expect(queryLqlEventsMock).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout-api" | summarize count() by service | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
      expect(useQueryStore.getState().getActiveQuery()).toBe(
        'from events | where service = "checkout-api" | summarize count() by service | limit 100',
      );
    });
  });

  it("supports diff selection on rows without event_id, disables Compare (1/2), and opens EventDiffModal at 2/2", async () => {
    queryLqlEventsMock.mockResolvedValue({
      columns: ["service", "event_count", "p95_duration_ms"],
      rows: [
        { service: "checkout-api", event_count: 1420, p95_duration_ms: 248 },
        { service: "auth-service", event_count: 980, p95_duration_ms: 112 },
      ],
      duration_ms: 18,
    });

    renderExplore();

    const checkboxes = await screen.findAllByRole("checkbox", { name: "Select event for diff" });
    const [row1Checkbox, row2Checkbox] = checkboxes;

    fireEvent.click(row1Checkbox);

    const compareOne = screen.getByRole("button", { name: /Compare \(1\/2\)/i }) as HTMLButtonElement;
    expect(compareOne.disabled).toBe(true);
    expect(screen.getByText(/Select 1 more row to compare/i)).toBeTruthy();

    fireEvent.click(row2Checkbox);

    const compareTwo = screen.getByRole("button", { name: /Compare \(2\/2\)/i }) as HTMLButtonElement;
    expect(compareTwo.disabled).toBe(false);
    expect(screen.getByText("2/2 selected for diff")).toBeTruthy();

    fireEvent.click(compareTwo);
    expect(await screen.findByText("Event Comparison Diff")).toBeTruthy();
  });

  it("toasts Added or Removed from comparison diff in EventDetailDrawer based on toggle outcome", () => {
    let selected = false;
    const toggle = vi.fn(() => {
      selected = !selected;
      return selected ? ("added" as const) : ("removed" as const);
    });

    const row = { service: "checkout-api", event_count: 1420 };
    const { rerender } = render(
      <EventDetailDrawer
        event={row}
        open={true}
        onOpenChange={() => {}}
        onAddToDiff={toggle}
        isSelectedForDiff={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Compare Diff/i }));
    expect(toastMock.success).toHaveBeenCalledWith("Added to comparison diff");

    rerender(
      <EventDetailDrawer
        event={row}
        open={true}
        onOpenChange={() => {}}
        onAddToDiff={toggle}
        isSelectedForDiff={true}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Remove from Diff/i }));
    expect(toastMock.info).toHaveBeenCalledWith("Removed from comparison diff");
  });

  it("renders explicit error states across toolbar, EventDataGrid, and FacetSidebar and disables exports", async () => {
    queryLqlEventsMock.mockRejectedValue(new Error("syntax error near unexpected token"));

    renderExplore();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByText("Data Grid (Query failed)")).toBeTruthy();
      expect(screen.getByText("Facets unavailable")).toBeTruthy();
    });

    expect(screen.queryByText("0 rows")).toBeNull();
    expect(screen.queryByText("No events found matching current query.")).toBeNull();
    expect(screen.queryByText("No facets discovered from current results.")).toBeNull();

    const exportButtons = screen.getAllByTitle("Export unavailable while query has errors") as HTMLButtonElement[];
    expect(exportButtons).toHaveLength(2);
    expect(exportButtons.every((btn) => btn.disabled)).toBe(true);
  });

  it("clears selected diff rows and closes EventDiffModal when the query changes", async () => {
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: [
          { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
          { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
        ],
        duration_ms: 12,
      })
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: [
          { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
          { event_id: "evt-3", timestamp: "2026-12-11T10:02:00Z", service: "billing-sync", level: "error" },
        ],
        duration_ms: 9,
      });

    renderExplore();

    const checkboxes = await screen.findAllByRole("checkbox", { name: "Select event for diff" });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);

    const compareButton = screen.getByRole("button", { name: /Compare \(2\/2\)/i });
    fireEvent.click(compareButton);
    expect(await screen.findByText("Event Comparison Diff")).toBeTruthy();

    const editor = screen.getByLabelText("LQL Editor");
    fireEvent.change(editor, { target: { value: 'from events | where level = "error" | limit 100' } });
    fireEvent.click(screen.getByRole("button", { name: /Run LQL/i, hidden: true }));

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
      expect(screen.queryByText("Event Comparison Diff")).toBeNull();
    });

    const nextCheckboxes = (await screen.findAllByRole("checkbox", {
      name: "Select event for diff",
    })) as HTMLInputElement[];
    expect(nextCheckboxes.every((checkbox) => !checkbox.checked)).toBe(true);
  });

  it("clears selected diff rows when the active database connection changes", async () => {
    listDatabaseConnectionsMock.mockResolvedValue([
      { name: "analytics-ch", backend: "clickhouse" },
    ]);
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: [
          { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
          { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
        ],
        duration_ms: 14,
      })
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: [
          { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
          { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
        ],
        duration_ms: 19,
      });

    renderExplore();

    await screen.findByRole("option", { name: "analytics-ch (clickhouse)" });
    const checkboxes = await screen.findAllByRole("checkbox", { name: "Select event for diff" });
    fireEvent.click(checkboxes[0]);
    expect(screen.getByRole("button", { name: /Compare \(1\/2\)/i })).toBeTruthy();

    const connectionSelect = screen.getByLabelText("Database connection");
    fireEvent.change(connectionSelect, { target: { value: "analytics-ch" } });

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      expect(queryLqlEventsMock).toHaveBeenLastCalledWith(
        "from events | where timestamp >= ago(1h) | limit 100",
        {},
        1000,
        "analytics-ch",
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
    });

    const nextCheckboxes = (await screen.findAllByRole("checkbox", {
      name: "Select event for diff",
    })) as HTMLInputElement[];
    expect(nextCheckboxes.every((checkbox) => !checkbox.checked)).toBe(true);
  });

  it("does not resurrect comparison selection or reopen EventDiffModal across timeRange A -> B -> A scope changes", async () => {
    const scopeARows = [
      { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
      { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
    ];
    const scopeBRows = [
      { event_id: "evt-9", timestamp: "2026-12-10T10:00:00Z", service: "billing-sync", level: "warn" },
    ];
    queryLqlEventsMock
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: scopeARows,
        duration_ms: 12,
      })
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: scopeBRows,
        duration_ms: 15,
      })
      .mockResolvedValueOnce({
        columns: ["event_id", "timestamp", "service", "level"],
        rows: scopeARows,
        duration_ms: 11,
      });

    renderExplore();

    const checkboxes = await screen.findAllByRole("checkbox", { name: "Select event for diff" });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);

    fireEvent.click(screen.getByRole("button", { name: /Compare \(2\/2\)/i }));
    expect(await screen.findByText("Event Comparison Diff")).toBeTruthy();

    // Scope A (1h) -> Scope B (24h)
    act(() => {
      useAppStore.getState().setTimeRange({ type: "relative", preset: "24h" });
    });

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
      expect(screen.queryByText("Event Comparison Diff")).toBeNull();
    });

    // Scope B (24h) -> Scope A (1h)
    act(() => {
      useAppStore.getState().setTimeRange({ type: "relative", preset: "1h" });
    });

    await waitFor(() => {
      expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
      expect(screen.queryByText("Event Comparison Diff")).toBeNull();
    });

    const returnedCheckboxes = (await screen.findAllByRole("checkbox", {
      name: "Select event for diff",
    })) as HTMLInputElement[];
    expect(returnedCheckboxes.every((checkbox) => !checkbox.checked)).toBe(true);
  });

  it("does not resurrect comparison selection or reopen EventDiffModal across connection A -> B -> A scope changes", async () => {
    listDatabaseConnectionsMock.mockResolvedValue([
      { name: "analytics-ch", backend: "clickhouse" },
    ]);
    const rows = [
      { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
      { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
    ];
    queryLqlEventsMock.mockResolvedValue({
      columns: ["event_id", "timestamp", "service", "level"],
      rows,
      duration_ms: 14,
    });

    renderExplore();

    await screen.findByRole("option", { name: "analytics-ch (clickhouse)" });
    const checkboxes = await screen.findAllByRole("checkbox", { name: "Select event for diff" });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);

    fireEvent.click(screen.getByRole("button", { name: /Compare \(2\/2\)/i }));
    expect(await screen.findByText("Event Comparison Diff")).toBeTruthy();

    // Scope A ("") -> Scope B ("analytics-ch") -> Scope A ("")
    const connectionSelect = screen.getByLabelText("Database connection");
    fireEvent.change(connectionSelect, { target: { value: "analytics-ch" } });

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
      expect(screen.queryByText("Event Comparison Diff")).toBeNull();
    });

    fireEvent.change(connectionSelect, { target: { value: "" } });

    await waitFor(() => {
      expect(queryLqlEventsMock).toHaveBeenCalledTimes(3);
      expect(screen.queryByRole("button", { name: /Compare \(/i })).toBeNull();
      expect(screen.queryByText("Event Comparison Diff")).toBeNull();
    });

    const returnedCheckboxes = (await screen.findAllByRole("checkbox", {
      name: "Select event for diff",
    })) as HTMLInputElement[];
    expect(returnedCheckboxes.every((checkbox) => !checkbox.checked)).toBe(true);
  });

  it("clears the docked EventDetailDrawer selection across query, timeRange A -> B -> A, and queryScopeRevision changes", async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 1024px)",
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      const scopeARows = [
        { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
        { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
      ];
      const scopeBRows = [
        { event_id: "evt-9", timestamp: "2026-12-10T10:00:00Z", service: "billing-sync", level: "warn" },
      ];
      queryLqlEventsMock
        .mockResolvedValueOnce({
          columns: ["event_id", "timestamp", "service", "level"],
          rows: scopeARows,
          duration_ms: 12,
        })
        .mockResolvedValueOnce({
          columns: ["event_id", "timestamp", "service", "level"],
          rows: scopeBRows,
          duration_ms: 15,
        })
        .mockResolvedValueOnce({
          columns: ["event_id", "timestamp", "service", "level"],
          rows: scopeARows,
          duration_ms: 11,
        })
        .mockResolvedValueOnce({
          columns: ["event_id", "timestamp", "service", "level"],
          rows: scopeARows,
          duration_ms: 10,
        });

      renderExplore();

      await screen.findAllByRole("checkbox", { name: "Select event for diff" });
      const firstRow = document.querySelector('tr[data-row-index="0"]');
      expect(firstRow).toBeTruthy();
      fireEvent.click(firstRow!);
      expect(await screen.findByTestId("docked-event-inspector")).toBeTruthy();

      // Scope A (1h) -> Scope B (24h): docked drawer closes and clears selection
      act(() => {
        useAppStore.getState().setTimeRange({ type: "relative", preset: "24h" });
      });

      await waitFor(() => {
        expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId("docked-event-inspector")).toBeNull();
      });

      // Scope B (24h) -> Scope A (1h): old selection must not resurrect
      act(() => {
        useAppStore.getState().setTimeRange({ type: "relative", preset: "1h" });
      });

      await waitFor(() => {
        expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
        expect(screen.queryByTestId("docked-event-inspector")).toBeNull();
      });

      // Re-open docked drawer, then bump queryScopeRevision -> closes and clears selection
      const refreshedRow = document.querySelector('tr[data-row-index="0"]');
      expect(refreshedRow).toBeTruthy();
      fireEvent.click(refreshedRow!);
      expect(await screen.findByTestId("docked-event-inspector")).toBeTruthy();

      act(() => {
        useAppStore.setState((state) => ({ queryScopeRevision: state.queryScopeRevision + 1 }));
      });

      await waitFor(() => {
        expect(screen.queryByTestId("docked-event-inspector")).toBeNull();
      });
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("clears the sheet EventDetailDrawer selection across query and connection A -> B -> A scope changes", async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      listDatabaseConnectionsMock.mockResolvedValue([
        { name: "analytics-ch", backend: "clickhouse" },
      ]);
      const rows = [
        { event_id: "evt-1", timestamp: "2026-12-11T10:00:00Z", service: "checkout-api", level: "info" },
        { event_id: "evt-2", timestamp: "2026-12-11T10:01:00Z", service: "auth-service", level: "error" },
      ];
      queryLqlEventsMock.mockResolvedValue({
        columns: ["event_id", "timestamp", "service", "level"],
        rows,
        duration_ms: 14,
      });

      renderExplore();

      await screen.findByRole("option", { name: "analytics-ch (clickhouse)" });
      await screen.findAllByRole("checkbox", { name: "Select event for diff" });
      const firstRow = document.querySelector('tr[data-row-index="0"]');
      expect(firstRow).toBeTruthy();
      fireEvent.click(firstRow!);

      expect(await screen.findByRole("dialog")).toBeTruthy();
      expect(screen.queryByTestId("docked-event-inspector")).toBeNull();

      // Scope A ("") -> Scope B ("analytics-ch"): sheet drawer closes and clears selection
      const connectionSelect = screen.getByLabelText("Database connection");
      fireEvent.change(connectionSelect, { target: { value: "analytics-ch" } });

      await waitFor(() => {
        expect(queryLqlEventsMock).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      // Scope B ("analytics-ch") -> Scope A (""): sheet drawer must not resurrect
      fireEvent.change(connectionSelect, { target: { value: "" } });

      await waitFor(() => {
        expect(queryLqlEventsMock).toHaveBeenCalledTimes(3);
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      // Re-open sheet drawer, then change query -> closes and clears selection
      const refreshedRow = document.querySelector('tr[data-row-index="0"]');
      expect(refreshedRow).toBeTruthy();
      fireEvent.click(refreshedRow!);
      expect(await screen.findByRole("dialog")).toBeTruthy();

      const editor = screen.getByLabelText("LQL Editor");
      fireEvent.change(editor, { target: { value: 'from events | where level = "error" | limit 100' } });
      fireEvent.click(screen.getByRole("button", { name: /Run LQL/i, hidden: true }));

      await waitFor(() => {
        expect(queryLqlEventsMock).toHaveBeenCalledTimes(4);
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });
});
