// @vitest-environment jsdom

import React from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () => Promise.resolve([]),
}));
vi.mock("@/lib/hooks", () => ({
  useQueryEvents: () => ({
    data: { columns: ["timestamp", "service"], rows: [], duration_ms: 5 },
    isLoading: false,
    isFetching: false,
    isSuccess: false,
    isError: false,
    error: null,
  }),
}));
vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="Explore LQL editor"
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));
vi.mock("recharts", () => {
  const children = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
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

import QueriesPage from "@/pages/queries";
import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialQueryState = useQueryStore.getState();
const initialDashboardState = useDashboardStore.getState();

describe("Saved queries decoupled from dashboards", () => {
  beforeEach(() => {
    useQueryStore.setState({
      ...initialQueryState,
      tabs: [{ id: "tab-1", title: "Slow Checkout", query: 'from events | where service = "checkout" | limit 25' }],
      activeTabId: "tab-1",
      history: [],
      savedQueries: [],
    });
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    cleanup();
    useQueryStore.setState(initialQueryState, true);
    useDashboardStore.setState(initialDashboardState, true);
  });

  it("shows empty state on /queries on a fresh session with zero starter dashboard panels", () => {
    const dashboardPanelCount = useDashboardStore.getState().getActiveDashboard()!.panels.length;
    expect(dashboardPanelCount).toBeGreaterThan(0);

    render(
      <MemoryRouter>
        <QueriesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("No saved queries yet")).toBeTruthy();
    expect(screen.queryByText("Ingested Events")).toBeNull();
  });

  it("saves and deletes queries in useQueryStore without mutating useDashboardStore", () => {
    const panelsBefore = useDashboardStore
      .getState()
      .getActiveDashboard()!
      .panels.map((p) => p.id);

    render(
      <MemoryRouter>
        <QueriesPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));
    fireEvent.change(screen.getByPlaceholderText("Recent errors"), {
      target: { value: "Checkout 5xx" },
    });
    fireEvent.change(screen.getByPlaceholderText('from events | where level = "error" | limit 10'), {
      target: { value: "from events | where status_code >= 500 | limit 20" },
    });
    const saveButtons = screen.getAllByRole("button", { name: "Save Query" });
    fireEvent.click(saveButtons[saveButtons.length - 1]);

    expect(useQueryStore.getState().savedQueries).toHaveLength(1);
    expect(useQueryStore.getState().savedQueries[0].name).toBe("Checkout 5xx");
    expect(
      useDashboardStore
        .getState()
        .getActiveDashboard()!
        .panels.map((p) => p.id)
    ).toEqual(panelsBefore);

    fireEvent.click(screen.getByLabelText("Delete saved query Checkout 5xx"));

    expect(useQueryStore.getState().savedQueries).toHaveLength(0);
    expect(
      useDashboardStore
        .getState()
        .getActiveDashboard()!
        .panels.map((p) => p.id)
    ).toEqual(panelsBefore);
  });

  it("allows saving the active query from /explore so it appears on /queries", () => {
    const panelsBefore = useDashboardStore
      .getState()
      .getActiveDashboard()!
      .panels.map((p) => p.id);

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));
    const nameInput = screen.getByLabelText("Query Name") as HTMLInputElement;
    expect(nameInput.value).toBe("Slow Checkout");

    fireEvent.change(nameInput, { target: { value: "Checkout Errors" } });
    fireEvent.click(screen.getByRole("button", { name: "Save to Queries" }));

    expect(useQueryStore.getState().savedQueries).toHaveLength(1);
    expect(useQueryStore.getState().savedQueries[0]).toMatchObject({
      name: "Checkout Errors",
      query: 'from events | where service = "checkout" | limit 25',
    });
    expect(
      useDashboardStore
        .getState()
        .getActiveDashboard()!
        .panels.map((p) => p.id)
    ).toEqual(panelsBefore);

    cleanup();

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("Checkout Errors")).toBeTruthy();
    expect(screen.getByText('from events | where service = "checkout" | limit 25')).toBeTruthy();
  });
});
