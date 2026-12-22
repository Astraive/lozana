// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import QueriesPage from "@/pages/queries";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useQueryStore } from "@/stores/query.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => (
    <textarea
      aria-label="LQL Query"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

function resetStores() {
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState({
    dashboards: structuredClone(STARTER_PRESETS),
    activeDashboardId: STARTER_PRESETS[0].id,
  });
  useQueryStore.setState({
    tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100" }],
    activeTabId: "tab-1",
    history: [],
    tabExecution: {},
    tabVisualState: {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStores();
});

afterEach(() => {
  cleanup();
});

describe("Saved Queries page (dedicated library decoupled from dashboards)", () => {
  it("creates, edits, searches, and deletes saved queries without mutating dashboard panels", () => {
    const initialPanelCounts = useDashboardStore
      .getState()
      .dashboards.map((d) => d.panels.length);

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    // Empty state
    expect(screen.getByText("No saved queries yet")).toBeTruthy();

    // Create a saved query
    const saveButtons = screen.getAllByRole("button", { name: /Save Query/i });
    fireEvent.click(saveButtons[0]!);
    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout Errors" },
    });
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: 'from events | where level = "error" | limit 50' },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save Query$/i }));

    expect(screen.getByText("Checkout Errors")).toBeTruthy();
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(
      useDashboardStore.getState().dashboards.map((d) => d.panels.length)
    ).toEqual(initialPanelCounts);

    // Edit the saved query
    fireEvent.click(screen.getByRole("button", { name: "Edit Checkout Errors" }));
    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout Fatal Errors" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(screen.getByText("Checkout Fatal Errors")).toBeTruthy();

    // Search filter
    const searchInput = screen.getByPlaceholderText("Filter saved queries...");
    fireEvent.change(searchInput, { target: { value: "nonexistent" } });
    expect(screen.getByText("No matching queries")).toBeTruthy();
    fireEvent.change(searchInput, { target: { value: "Fatal" } });
    expect(screen.getByText("Checkout Fatal Errors")).toBeTruthy();

    // Delete the saved query — must confirm via dialog and leave all dashboard panels intact
    fireEvent.click(screen.getByRole("button", { name: "Delete Checkout Fatal Errors" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);
    expect(
      useDashboardStore.getState().dashboards.map((d) => d.panels.length)
    ).toEqual(initialPanelCounts);
  });

  it("links Run to /explore?q=... and preserves viewMode when promoting via Add to Dashboard", () => {
    useSavedQueriesStore.getState().addSavedQuery({
      title: "P95 Latency",
      query: "from events | summarize p95(duration_ms) by service",
      viewMode: "bar",
    });

    const beforePanels = useDashboardStore.getState().getActiveDashboard()!.panels.length;

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    const runLink = screen.getByRole("link", { name: /Run/i });
    expect(runLink.getAttribute("href")).toBe(
      `/explore?q=${encodeURIComponent("from events | summarize p95(duration_ms) by service")}`
    );

    // Explicit opt-in Add to Dashboard preserves saved viewMode as panel type
    fireEvent.click(screen.getByRole("button", { name: /Add to Dashboard/i }));

    const afterPanels = useDashboardStore.getState().getActiveDashboard()!.panels;
    expect(afterPanels.length).toBe(beforePanels + 1);
    expect(afterPanels[afterPanels.length - 1].title).toBe("P95 Latency");
    expect(afterPanels[afterPanels.length - 1].type).toBe("bar");
    // Saved query still exists in library
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
  });
});
