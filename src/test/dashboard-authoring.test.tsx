// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { useAppStore } from "@/stores/app.store";

const executedQueries = vi.hoisted(() => [] as string[]);

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: (query: string, _params?: unknown, _limit?: unknown, enabled = true) => {
    if (enabled) {
      executedQueries.push(query);
    }
    return {
      data: {
        columns: ["timestamp", "event_count"],
        rows: [{ timestamp: "2026-01-01T00:00:00Z", event_count: 12 }],
        duration_ms: 4,
      },
      isLoading: false,
      isFetching: false,
      error: null,
    };
  },
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="LQL query editor"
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

import DashboardsPage from "@/pages/dashboards";
import { PanelEditorModal } from "@/components/dashboard/PanelEditorModal";
import { PanelWrapper } from "@/components/panels/PanelWrapper";
import { useDashboardStore } from "@/stores/dashboard.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";
import type { Dashboard, Panel } from "@/types/dashboard";

const initialState = useDashboardStore.getState();

function createTestDashboard(overrides?: Partial<Dashboard>): Dashboard {
  return {
    id: "dash-test",
    title: "Test Dashboard",
    description: "Test description",
    tags: ["custom"],
    timeRange: "1h",
    variables: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    isPreset: false,
    panels: [
      {
        id: "p-1",
        title: "First Panel",
        type: "stat",
        query: 'from events | where service = "$service" | summarize count()',
        position: { x: 0, y: 0, w: 3, h: 3 },
      },
      {
        id: "p-2",
        title: "Second Panel",
        type: "timeseries",
        query: "from events | summarize count() by bin(timestamp, 5m)",
        position: { x: 3, y: 0, w: 6, h: 4 },
      },
      {
        id: "p-3",
        title: "Notes Panel",
        type: "markdown",
        query: "",
        content: "# Runbook",
        position: { x: 9, y: 0, w: 3, h: 3 },
      },
    ],
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

beforeEach(() => {
  executedQueries.length = 0;
  localStorage.clear();
  useDashboardStore.setState({
    dashboards: [createTestDashboard()],
    activeDashboardId: "dash-test",
    variableValues: { service: "checkout-api" },
    isEditingLayout: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useDashboardStore.setState(initialState, true);
  vi.restoreAllMocks();
});

describe("Dashboard store layout & preset actions", () => {
  it("reorders panels and ignores out-of-range or no-op moves", () => {
    const store = useDashboardStore.getState();
    store.reorderPanelsInActiveDashboard(0, 2);
    expect(useDashboardStore.getState().getActiveDashboard()!.panels.map((p) => p.id)).toEqual([
      "p-2",
      "p-3",
      "p-1",
    ]);

    store.reorderPanelsInActiveDashboard(-1, 1);
    store.reorderPanelsInActiveDashboard(0, 10);
    store.reorderPanelsInActiveDashboard(1, 1);
    expect(useDashboardStore.getState().getActiveDashboard()!.panels.map((p) => p.id)).toEqual([
      "p-2",
      "p-3",
      "p-1",
    ]);
  });

  it("restoreStarterPresets restores all starter presets while keeping custom dashboards", () => {
    const custom = createTestDashboard({ id: "dash-custom-1", title: "My Custom Dash", isPreset: false });
    useDashboardStore.setState({
      dashboards: [custom],
      activeDashboardId: "dash-custom-1",
    });

    useDashboardStore.getState().restoreStarterPresets();

    const state = useDashboardStore.getState();
    expect(state.dashboards.some((d) => d.id === "dash-custom-1")).toBe(true);
    for (const preset of STARTER_PRESETS) {
      expect(state.dashboards.some((d) => d.id === preset.id)).toBe(true);
    }
    expect(state.activeDashboardId).toBe("dash-custom-1");
  });
});

describe("DashboardsPage inline layout editing", () => {
  it("toggles inline controls, reorders panels, resizes width/height, and hides controls on Finish Editing", () => {
    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <DashboardsPage />
      </MemoryRouter>
    );

    expect(screen.queryAllByTestId("panel-layout-controls")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Edit Layout" }));
    expect(screen.getByRole("button", { name: "Finish Editing" })).toBeTruthy();
    expect(screen.getAllByTestId("panel-layout-controls")).toHaveLength(3);

    // Move first panel forward
    expect(screen.getByRole("button", { name: "Move First Panel backward" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Move First Panel forward" }));
    expect(useDashboardStore.getState().getActiveDashboard()!.panels.map((p) => p.id)).toEqual([
      "p-2",
      "p-1",
      "p-3",
    ]);

    // Resize First Panel width to 8 and height to L (6)
    fireEvent.click(screen.getByRole("button", { name: "Set First Panel width to 8 columns" }));
    fireEvent.click(screen.getByRole("button", { name: "Set First Panel height to L" }));

    const resized = useDashboardStore.getState().getActiveDashboard()!.panels.find((p) => p.id === "p-1")!;
    expect(resized.position.w).toBe(8);
    expect(resized.position.h).toBe(6);

    // Finish editing hides inline controls while preserving changes
    fireEvent.click(screen.getByRole("button", { name: "Finish Editing" }));
    expect(screen.queryAllByTestId("panel-layout-controls")).toHaveLength(0);
    expect(useDashboardStore.getState().getActiveDashboard()!.panels.map((p) => p.id)).toEqual([
      "p-2",
      "p-1",
      "p-3",
    ]);
  });
});

describe("PanelEditorModal grid sizing and debounced preview", () => {
  it("displays current position.w and position.h and saves updated position", () => {
    const onSave = vi.fn();
    const panel: Panel = {
      id: "p-edit",
      title: "Latency",
      type: "timeseries",
      query: "from events | limit 5",
      position: { x: 0, y: 0, w: 8, h: 6 },
    };

    render(
      <PanelEditorModal
        panel={panel}
        open
        onOpenChange={() => {}}
        onSave={onSave}
      />
    );

    const widthSelect = screen.getByLabelText("Grid Width") as HTMLSelectElement;
    const heightSelect = screen.getByLabelText("Grid Height") as HTMLSelectElement;
    expect(widthSelect.value).toBe("8");
    expect(heightSelect.value).toBe("6");

    fireEvent.change(widthSelect, { target: { value: "12" } });
    fireEvent.change(heightSelect, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Changes" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].position).toEqual({ x: 0, y: 0, w: 12, h: 8 });
  });

  it("debounces continuous typing by 500 ms and supports immediate Run Preview and Ctrl/Cmd+Enter", () => {
    vi.useFakeTimers();
    const panel: Panel = {
      id: "p-debounce",
      title: "Live Query",
      type: "timeseries",
      query: "from events",
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    render(
      <PanelEditorModal
        panel={panel}
        open
        onOpenChange={() => {}}
        onSave={() => {}}
      />
    );

    // Clear initial mount preview query
    const scopeQuery = (query: string) =>
      applyTimeRangeToLql(query, useAppStore.getState().timeRange).query;
    const initialScopedQuery = scopeQuery("from events");
    executedQueries.length = 0;

    const editor = screen.getByLabelText("LQL query editor");
    const targetQuery = "from events | where level = 'error' | limit 25";
    const expectedTargetQuery = scopeQuery(targetQuery);

    // Simulate continuous typing (30+ characters, 50ms apart)
    for (let i = 1; i <= targetQuery.length; i++) {
      fireEvent.change(editor, { target: { value: targetQuery.slice(0, i) } });
      act(() => {
        vi.advanceTimersByTime(50);
      });
    }

    // No new query should have executed yet (still within 500ms of last keystroke)
    expect(executedQueries.filter((q) => q !== initialScopedQuery)).toHaveLength(0);

    // Advance remaining time to hit 500ms after last keystroke
    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(executedQueries).toContain(expectedTargetQuery);

    // Test immediate Run Preview button
    executedQueries.length = 0;
    const immediateQuery = "from events | limit 99";
    const expectedImmediateQuery = scopeQuery(immediateQuery);
    fireEvent.change(editor, { target: { value: immediateQuery } });
    expect(executedQueries.filter((q) => q === expectedImmediateQuery)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Run Preview" }));
    expect(executedQueries).toContain(expectedImmediateQuery);

    // Test Cmd/Ctrl+Enter shortcut
    executedQueries.length = 0;
    const shortcutQuery = "from events | limit 42";
    const expectedShortcutQuery = scopeQuery(shortcutQuery);
    fireEvent.change(editor, { target: { value: shortcutQuery } });
    expect(executedQueries.filter((q) => q === expectedShortcutQuery)).toHaveLength(0);
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    expect(executedQueries).toContain(expectedShortcutQuery);
  });
});

describe("Reset Starter Presets confirmation dialog", () => {
  it("confirms before resetting and supports Cancel, Restore Presets Only, and Reset All Dashboards", () => {
    const custom = createTestDashboard({ id: "dash-custom-keep", title: "Custom Analytics", isPreset: false });
    useDashboardStore.setState({
      dashboards: [custom],
      activeDashboardId: "dash-custom-keep",
    });

    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <DashboardsPage />
      </MemoryRouter>
    );

    const openResetDialog = () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions" }));
      fireEvent.click(screen.getByText("Reset Starter Presets"));
    };

    // Cancel preserves current dashboards without modifying them
    openResetDialog();
    expect(screen.getByText(/1 custom dashboard/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useDashboardStore.getState().dashboards).toHaveLength(1);

    // Restore Presets Only keeps custom dashboard and restores starter presets
    openResetDialog();
    fireEvent.click(screen.getByRole("button", { name: "Restore Presets Only" }));
    expect(useDashboardStore.getState().dashboards.some((d) => d.id === "dash-custom-keep")).toBe(true);
    expect(useDashboardStore.getState().dashboards.length).toBe(STARTER_PRESETS.length + 1);

    // Reset All Dashboards replaces everything with starter presets
    openResetDialog();
    fireEvent.click(screen.getByRole("button", { name: "Reset All Dashboards" }));
    expect(useDashboardStore.getState().dashboards.some((d) => d.id === "dash-custom-keep")).toBe(false);
    expect(useDashboardStore.getState().dashboards).toHaveLength(STARTER_PRESETS.length);
  });
});

describe("PanelWrapper Open in Explore action", () => {
  it("navigates to /explore with the interpolated LQL query for query-backed panels", () => {
    const panel: Panel = {
      id: "p-explore",
      title: "Checkout Errors",
      type: "timeseries",
      query: 'from events | where service = "$service" and level = "error"',
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <Routes>
          <Route
            path="/dashboards"
            element={
              <PanelWrapper panel={panel} onEdit={() => {}}>
                {() => <div>Panel Body</div>}
              </PanelWrapper>
            }
          />
          <Route path="/explore" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "Checkout Errors actions" }));
    fireEvent.click(screen.getByText("Open in Explore"));

    const expectedQuery = 'from events | where service = "checkout-api" and level = "error"';
    expect(screen.getByTestId("location-probe").textContent).toBe(
      `/explore?q=${encodeURIComponent(expectedQuery)}`
    );
  });

  it("omits Open in Explore for markdown panels", () => {
    const markdownPanel: Panel = {
      id: "p-md",
      title: "Runbook",
      type: "markdown",
      query: "from events | limit 10",
      content: "# Notes",
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <PanelWrapper panel={markdownPanel} onEdit={() => {}}>
          {() => <div>Markdown Body</div>}
        </PanelWrapper>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "Runbook actions" }));
    expect(screen.queryByText("Open in Explore")).toBeNull();
    expect(screen.getByText("Edit Panel")).toBeTruthy();
  });
});
