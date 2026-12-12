// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import QueriesPage from "@/pages/queries";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useQueryStore } from "@/stores/query.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

const { navigateMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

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

    render(<QueriesPage />);

    // Empty state
    expect(screen.getByText("No saved queries yet")).toBeTruthy();

    // Create a saved query
    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));
    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout Errors" },
    });
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: 'from events | where level = "error" | limit 50' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save to Library" }));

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

    // Delete the saved query — must leave all dashboard panels intact
    fireEvent.click(screen.getByRole("button", { name: "Delete Checkout Fatal Errors" }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);
    expect(
      useDashboardStore.getState().dashboards.map((d) => d.panels.length)
    ).toEqual(initialPanelCounts);
  });

  it("opens a saved query in a new Explore tab and supports explicit Add to Dashboard", () => {
    useSavedQueriesStore.getState().addSavedQuery({
      title: "P95 Latency",
      query: "from events | summarize p95(duration_ms) by service",
      viewMode: "bar",
    });

    const beforePanels = useDashboardStore.getState().getActiveDashboard()!.panels.length;

    render(<QueriesPage />);

    // Open in Explore creates a new tab with the saved title, query, and viewMode
    fireEvent.click(screen.getByRole("button", { name: /Open in Explore/i }));
    const tabs = useQueryStore.getState().tabs;
    expect(tabs).toHaveLength(2);
    expect(tabs[1].title).toBe("P95 Latency");
    expect(tabs[1].query).toBe("from events | summarize p95(duration_ms) by service");
    expect(tabs[1].activeView).toBe("bar");
    expect(navigateMock).toHaveBeenCalledWith("/explore", {
      state: { runTabId: tabs[1].id },
    });

    // Explicit opt-in Add to Dashboard
    fireEvent.click(screen.getByRole("button", { name: /Add to Dashboard/i }));
    fireEvent.click(screen.getByRole("button", { name: "Add Panel" }));

    const afterPanels = useDashboardStore.getState().getActiveDashboard()!.panels;
    expect(afterPanels.length).toBe(beforePanels + 1);
    expect(afterPanels[afterPanels.length - 1].title).toBe("P95 Latency");
    expect(afterPanels[afterPanels.length - 1].type).toBe("bar");
    // Saved query still exists in library
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
  });
});
