// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import * as eventsApi from "@/lib/api/events";

// Replace Monaco Editor with a simple controlled textarea for deterministic DOM testing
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

// Stub chart components so Recharts ResizeObserver isn't required in jsdom
vi.mock("@/components/charts/TimeSeriesChart", () => ({
  TimeSeriesChart: () => <div data-testid="timeseries-chart" />,
}));
vi.mock("@/components/charts/BarChart", () => ({
  BarChart: () => <div data-testid="bar-chart" />,
}));
vi.mock("@/components/charts/PieChart", () => ({
  PieChart: () => <div data-testid="pie-chart" />,
}));
vi.mock("@/lib/hooks", () => ({
  useCollectorSchema: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}));

function renderExplore(initialEntry = "/explore") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ExplorePage />
    </MemoryRouter>
  );
}

describe("Explore multi-tab runtime state, tab controls, and Query History", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeEnvironment: "production",
      activeCollector: "",
      activeDatabaseConnection: "",
      queryScopeRevision: 0,
    });
    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Error Rate",
          query: 'from events | where level == "error"',
          isPinned: false,
          activeView: "table",
          connection: "",
        },
      ],
      activeTabId: "tab-1",
      history: [],
      tabExecution: {},
      tabVisualState: {},
    });
    vi.spyOn(eventsApi, "listDatabaseConnections").mockResolvedValue([
      {
        name: "analytics-pg",
        backend: "postgres",
        enabled: true,
        primary: false,
        capabilities: ["lql"],
        health: "healthy",
      },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("isolates results, view mode, error banner, and history across tabs and remounts", async () => {
    const queryMock = vi
      .spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event_id", "service"],
        rows: [{ event_id: "evt-err-1", service: "checkout-api" }],
        duration_ms: 24,
      })
      .mockRejectedValueOnce(
        new eventsApi.LqlQueryError("compile failed", 400, [
          { message: "Unknown column 'status_cod' in where clause" },
        ])
      );

    const { unmount } = renderExplore();

    // Tab 1 auto-executes once on initial mount when not yet executed
    await waitFor(() => {
      expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("24ms")).toBeTruthy();
    expect(useQueryStore.getState().history).toHaveLength(1);

    // Switch Tab 1 to JSON view
    fireEvent.click(screen.getAllByRole("button", { name: /^json$/i })[0]);
    expect(screen.getByText(/"evt-err-1"/)).toBeTruthy();

    // Open Tab 2 and run a failing query on analytics-pg
    fireEvent.click(screen.getByRole("button", { name: /new tab/i }));
    const editor = screen.getByLabelText("LQL Editor");
    fireEvent.change(editor, {
      target: { value: "from events | where status_cod >= 500" },
    });
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /analytics-pg/i })).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Database connection"), {
      target: { value: "analytics-pg" },
    });
    fireEvent.click(screen.getByRole("button", { name: /run lql/i }));

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(within(alert).getByText(/Unknown column 'status_cod' in where clause/)).toBeTruthy();
    expect(useQueryStore.getState().history).toHaveLength(2);
    expect(useQueryStore.getState().history[0].durationMs).toBeGreaterThan(0);
    expect(useQueryStore.getState().history[0].connection).toBe("analytics-pg");

    // Switch back to Tab 1: restores JSON view & rows without re-running or duplicating history
    fireEvent.click(screen.getByText("Error Rate"));
    expect(screen.getByText(/"evt-err-1"/)).toBeTruthy();
    expect(screen.queryByText(/Unknown column 'status_cod'/)).toBeNull();
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(useQueryStore.getState().history).toHaveLength(2);

    // Remount Explore: preserves runtime state and adds zero duplicate history entries
    unmount();
    renderExplore();
    expect(screen.getByText(/"evt-err-1"/)).toBeTruthy();
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(useQueryStore.getState().history).toHaveLength(2);
  });

  it("shows stale-result notice when editing query or connection, keeps Refresh targeting submitted query/connection, and clears notice on Re-run", async () => {
    const queryMock = vi
      .spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValue({
        columns: ["event_id", "service"],
        rows: [{ event_id: "evt-1", service: "checkout-api" }],
        duration_ms: 24,
      });

    renderExplore();

    await waitFor(() => {
      expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /analytics-pg/i })).toBeTruthy();
    });
    expect(screen.queryByText(/Query edited since last run/i)).toBeNull();
    expect(screen.queryByText(/Connection changed since last run/i)).toBeNull();

    // Edit query -> stale banner appears without auto-running
    fireEvent.change(screen.getByLabelText("LQL Editor"), {
      target: { value: 'from events | where level == "error" | limit 50' },
    });
    expect(
      screen.getByText(/Query edited since last run\. Showing results from previous run \(24ms, 1 rows\)\./i)
    ).toBeTruthy();
    expect(queryMock).toHaveBeenCalledTimes(1);

    // Change tab connection while draft is edited -> re-runs last submitted query on new connection,
    // preserving the unsubmitted draft and keeping the stale-result notice visible
    fireEvent.change(screen.getByLabelText("Database connection"), {
      target: { value: "analytics-pg" },
    });
    await waitFor(() => {
      expect(queryMock).toHaveBeenCalledTimes(2);
    });
    expect(queryMock).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where level == "error"',
      {},
      1000,
      "analytics-pg",
      { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) },
    );
    expect(
      screen.getByText(/Query edited since last run\. Showing results from previous run \(24ms, 1 rows\)\./i)
    ).toBeTruthy();

    // Clicking Refresh now targets the last submitted query & connection, preserving draft & stale state
    fireEvent.click(screen.getByRole("button", { name: /refresh now/i }));
    await waitFor(() => {
      expect(queryMock).toHaveBeenCalledTimes(3);
    });
    expect(queryMock).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where level == "error"',
      {},
      1000,
      "analytics-pg",
      { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) },
    );

    // Click Re-run -> executes the edited draft query on the new connection and clears stale banner
    fireEvent.click(screen.getByRole("button", { name: /re-run/i }));
    await waitFor(() => {
      expect(queryMock).toHaveBeenCalledTimes(4);
      expect(screen.queryByText(/Query edited since last run/i)).toBeNull();
      expect(screen.queryByText(/Connection changed since last run/i)).toBeNull();
    });
    expect(queryMock).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where level == "error" | limit 50',
      {},
      1000,
      "analytics-pg",
      { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) },
    );
  });

  it("supports tab menu rename/pin/close protection and double-click inline rename", async () => {
    vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["event_id"],
      rows: [],
      duration_ms: 5,
    });
    renderExplore();

    // Add a second tab
    fireEvent.click(screen.getByRole("button", { name: /new tab/i }));
    expect(screen.getByText("Query 2")).toBeTruthy();

    // Double-click inline rename on Query 2
    fireEvent.doubleClick(screen.getByText("Query 2"));
    const input = screen.getByLabelText("Rename tab");
    fireEvent.change(input, { target: { value: "Checkout 5xx" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("Checkout 5xx")).toBeTruthy();

    // Pin Checkout 5xx via tab dropdown menu -> moves to front & hides close button
    fireEvent.click(screen.getByLabelText("Tab options for Checkout 5xx"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin tab" }));

    expect(useQueryStore.getState().tabs[0].title).toBe("Checkout 5xx");
    expect(useQueryStore.getState().tabs[0].isPinned).toBe(true);
    expect(screen.queryByLabelText("Close Checkout 5xx")).toBeNull();
    expect(screen.getByLabelText("Close Error Rate")).toBeTruthy();

    // Open menu on pinned tab: shows Unpin tab and omits Close tab
    fireEvent.click(screen.getByLabelText("Tab options for Checkout 5xx"));
    expect(screen.getByRole("menuitem", { name: "Unpin tab" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Close tab" })).toBeNull();
  });

  it("displays local-browser copy, connection badges, inline errors, search, and replays query + connection in QueryHistoryDrawer", async () => {
    const queryMock = vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["event_id"],
      rows: [{ event_id: "evt-replayed" }],
      duration_ms: 15,
    });

    useQueryStore.setState({
      history: [
        {
          id: "h-1",
          query: "from events | where status_cod >= 500",
          executedAt: new Date().toISOString(),
          durationMs: 148,
          rowCount: 0,
          connection: "analytics-pg",
          error: "Unknown column 'status_cod' in where clause",
        },
        {
          id: "h-2",
          query: 'from events | where level == "error"',
          executedAt: new Date().toISOString(),
          durationMs: 31,
          rowCount: 18,
        },
      ],
    });

    renderExplore();
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /analytics-pg/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /history/i }));

    expect(
      screen.getByText("Saved locally in this browser (up to 50 recent queries)")
    ).toBeTruthy();
    expect(screen.getByText("Unknown column 'status_cod' in where clause")).toBeTruthy();
    expect(screen.getByText("analytics-pg")).toBeTruthy();
    expect(screen.getByText("148ms")).toBeTruthy();

    // Filter by connection name
    const drawer = screen.getByRole("dialog");
    const searchInput = within(drawer).getByPlaceholderText("Search history or connection...");
    fireEvent.change(searchInput, { target: { value: "analytics-pg" } });
    expect(within(drawer).getByText("from events | where status_cod >= 500")).toBeTruthy();
    expect(within(drawer).queryByText('from events | where level == "error"')).toBeNull();

    // Clicking the entry loads both query and connection into the active tab and executes
    fireEvent.click(within(drawer).getByText("from events | where status_cod >= 500"));
    await waitFor(() => {
      expect(queryMock).toHaveBeenCalledWith(
        "from events | where timestamp >= ago(1h) | where status_cod >= 500",
        {},
        1000,
        "analytics-pg",
        { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) }
      );
    });
    expect(useQueryStore.getState().tabs[0].connection).toBe("analytics-pg");
  });

  it("clears old-scope results and ignores stale responses when app query scope changes", async () => {
    let resolveStale!: (val: {
      columns: string[];
      rows: Record<string, unknown>[];
      duration_ms: number;
    }) => void;

    vi.spyOn(eventsApi, "queryLqlEvents")
      .mockResolvedValueOnce({
        columns: ["event_id", "service"],
        rows: [{ event_id: "prod-evt-1", service: "prod-checkout" }],
        duration_ms: 20,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStale = resolve;
          })
      )
      .mockResolvedValueOnce({
        columns: ["event_id", "service"],
        rows: [{ event_id: "stg-evt-1", service: "staging-checkout" }],
        duration_ms: 15,
      });

    renderExplore();

    await waitFor(() => {
      expect(screen.getAllByText("prod-checkout").length).toBeGreaterThan(0);
    });

    // Start a second query in the current scope that stays in flight
    fireEvent.click(screen.getByRole("button", { name: /run lql/i }));

    // Switch app environment -> increments queryScopeRevision, clears old-scope results,
    // and re-runs the active tab in the new scope
    act(() => {
      useAppStore.getState().setActiveEnvironment("staging");
    });

    await waitFor(() => {
      expect(screen.queryByText("prod-checkout")).toBeNull();
      expect(screen.getAllByText("staging-checkout").length).toBeGreaterThan(0);
    });

    // Resolve the stale in-flight request from the previous scope — UI must remain on staging
    await act(async () => {
      resolveStale({
        columns: ["event_id", "service"],
        rows: [{ event_id: "prod-evt-late", service: "prod-late-leak" }],
        duration_ms: 95,
      });
      await Promise.resolve();
    });

    expect(screen.queryByText("prod-late-leak")).toBeNull();
    expect(screen.getAllByText("staging-checkout").length).toBeGreaterThan(0);
  });
});
