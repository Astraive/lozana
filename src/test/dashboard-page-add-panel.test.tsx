// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: () => ({
    data: { columns: ["timestamp", "event_count"], rows: [{ timestamp: "2026-01-01T00:00:00Z", event_count: 3 }] },
    isLoading: false,
    isFetching: false,
    error: null,
  }),
}));
vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea aria-label="Local query editor" value={value} onChange={(event) => onChange?.(event.target.value)} />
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

import DashboardsPage from "@/pages/dashboards";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialState = useDashboardStore.getState();

afterEach(() => {
  cleanup();
  useDashboardStore.setState(initialState, true);
  vi.restoreAllMocks();
});

beforeEach(() => {
  const dashboard = useDashboardStore.getState().getActiveDashboard()!;
  useDashboardStore.setState({
    dashboards: [{ ...dashboard, id: "page-add-test", title: "Page add test", panels: [] }],
    activeDashboardId: "page-add-test",
    variableValues: {},
    isEditingLayout: false,
  });
});

it("defers saving a new panel until Apply Changes is clicked", () => {
  render(<DashboardsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Add Panel" }));
  expect(useDashboardStore.getState().getActiveDashboard()?.panels).toHaveLength(0);

  fireEvent.change(screen.getByPlaceholderText("e.g. Ingest Rate by Service"), { target: { value: "Edited latency" } });
  fireEvent.change(screen.getByLabelText("Local query editor"), { target: { value: "from events | limit 7" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply Changes" }));

  const stored = useDashboardStore.getState().getActiveDashboard()!.panels[0]!;
  expect({
    count: useDashboardStore.getState().getActiveDashboard()!.panels.length,
    title: stored.title,
    query: stored.query,
    dialogClosed: screen.queryByRole("dialog") === null,
  }).toEqual({
    count: 1,
    title: "Edited latency",
    query: "from events | limit 7",
    dialogClosed: true,
  });
});

it("leaves zero orphan panels when canceling Add Panel or Add First Panel", () => {
  render(<DashboardsPage />);

  fireEvent.click(screen.getByRole("button", { name: "Add Panel" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(useDashboardStore.getState().getActiveDashboard()?.panels).toHaveLength(0);

  fireEvent.click(screen.getByRole("button", { name: "Add First Panel" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(useDashboardStore.getState().getActiveDashboard()?.panels).toHaveLength(0);
});

it("reorders and resizes panels using inline controls in layout edit mode", () => {
  const dashboard = useDashboardStore.getState().getActiveDashboard()!;
  useDashboardStore.setState({
    dashboards: [
      {
        ...dashboard,
        panels: [
          {
            id: "panel-a",
            title: "Panel A",
            type: "stat",
            query: "from events | summarize count()",
            position: { x: 0, y: 0, w: 3, h: 3 },
          },
          {
            id: "panel-b",
            title: "Panel B",
            type: "stat",
            query: "from events | summarize count()",
            position: { x: 3, y: 0, w: 6, h: 4 },
          },
        ],
      },
    ],
    activeDashboardId: dashboard.id,
  });

  render(<DashboardsPage />);

  expect(screen.queryByLabelText("Move Panel A later")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Edit Layout" }));
  expect(screen.getByRole("button", { name: "Finish Editing" })).toBeTruthy();

  const moveAEarlier = screen.getByLabelText("Move Panel A earlier") as HTMLButtonElement;
  const moveALater = screen.getByLabelText("Move Panel A later") as HTMLButtonElement;
  expect(moveAEarlier.disabled).toBe(true);
  expect(moveALater.disabled).toBe(false);

  fireEvent.click(moveALater);
  expect(useDashboardStore.getState().getActiveDashboard()!.panels.map((p) => p.id)).toEqual([
    "panel-b",
    "panel-a",
  ]);

  fireEvent.change(screen.getByLabelText("Width for Panel A"), { target: { value: "8" } });
  fireEvent.change(screen.getByLabelText("Height for Panel A"), { target: { value: "6" } });

  const updatedPanelA = useDashboardStore
    .getState()
    .getActiveDashboard()!
    .panels.find((p) => p.id === "panel-a")!;
  expect(updatedPanelA.position.w).toBe(8);
  expect(updatedPanelA.position.h).toBe(6);
});
