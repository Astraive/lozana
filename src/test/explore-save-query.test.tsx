// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const toastSuccess = vi.fn();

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
    checkLqlQuery: () => Promise.resolve({ ok: true, diagnostics: [] }),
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
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (value: string) => void;
  }) => (
    <textarea
      aria-label="LQL editor"
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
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

    const editors = screen.getAllByLabelText(/LQL editor/i) as HTMLTextAreaElement[];
    const lqlInput = editors[editors.length - 1];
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
});
