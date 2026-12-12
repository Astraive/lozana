// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: toastMocks,
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: vi.fn().mockResolvedValue([]),
  queryLqlEvents: vi.fn().mockResolvedValue({
    columns: ["timestamp", "service"],
    rows: [],
    duration_ms: 4,
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="LQL Monaco Editor"
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

import QueriesPage from "@/pages/queries";
import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialQueryState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: 'from events | where level = "error" | limit 50' }],
  activeTabId: "tab-1",
  history: [],
  savedQueries: [],
  tabExecution: {},
  tabVisualState: {},
};

const initialDashboardState = useDashboardStore.getState();

beforeEach(() => {
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
  useQueryStore.setState(initialQueryState);
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState(initialDashboardState, true);
});

afterEach(() => {
  cleanup();
  useQueryStore.setState(initialQueryState);
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState(initialDashboardState, true);
  vi.clearAllMocks();
});

describe("QueriesPage", () => {
  it("shows empty state with Explore action on a fresh session instead of preset dashboard panels", () => {
    expect(useDashboardStore.getState().getActiveDashboard()?.panels.length).toBeGreaterThan(0);

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("No saved queries yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open Explore/i })).toBeTruthy();
    expect(screen.queryByText("Total Event Rate (5m)")).toBeNull();
  });

  it("creates, filters, edits, and deletes saved queries without mutating dashboards", () => {
    const dashboardsBefore = structuredClone(useDashboardStore.getState().dashboards);

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    // Open create modal from header button
    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));

    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout 5xx Errors" },
    });
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: 'from events | where service = "checkout" and status_code >= 500' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save to Library" }));

    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(toastMocks.success).toHaveBeenCalledWith('Saved "Checkout 5xx Errors" to library');
    expect(screen.getByText("Checkout 5xx Errors")).toBeTruthy();

    // Filter saved queries
    fireEvent.change(screen.getByPlaceholderText("Filter saved queries..."), {
      target: { value: "nonexistent" },
    });
    expect(screen.getByText("No matching queries")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Filter saved queries..."), {
      target: { value: "checkout" },
    });
    expect(screen.getByText("Checkout 5xx Errors")).toBeTruthy();

    // Edit saved query
    fireEvent.click(screen.getByRole("button", { name: "Edit Checkout 5xx Errors" }));
    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout 5xx by Route" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(useSavedQueriesStore.getState().queries[0]!.title).toBe("Checkout 5xx by Route");
    expect(toastMocks.success).toHaveBeenCalledWith('Updated "Checkout 5xx by Route"');

    // Open in Explore action is present
    expect(screen.getByRole("button", { name: /Open in Explore/i })).toBeTruthy();

    // Delete saved query
    fireEvent.click(screen.getByRole("button", { name: "Delete Checkout 5xx by Route" }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);
    expect(toastMocks.success).toHaveBeenCalledWith(
      'Deleted "Checkout 5xx by Route" from saved queries'
    );

    // Dashboards remained completely untouched
    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});

describe("ExplorePage Save Query action", () => {
  it("opens Save Query popover pre-filled with active tab title, validates inputs, and saves to useSavedQueriesStore without mutating dashboards", () => {
    const dashboardsBefore = structuredClone(useDashboardStore.getState().dashboards);

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));

    const titleInput = screen.getByLabelText("Query Name") as HTMLInputElement;
    const submitButton = screen.getByRole("button", {
      name: "Save to Library",
    }) as HTMLButtonElement;

    expect(titleInput.value).toBe("Query 1");
    expect(submitButton.disabled).toBe(false);

    // Whitespace-only title disables submit
    fireEvent.change(titleInput, { target: { value: "   " } });
    expect(submitButton.disabled).toBe(true);

    // Valid title enables submit
    fireEvent.change(titleInput, { target: { value: "Recent Error Events" } });
    expect(submitButton.disabled).toBe(false);

    fireEvent.click(submitButton);

    const saved = useSavedQueriesStore.getState().queries;
    expect(saved).toHaveLength(1);
    expect(saved[0]!.title).toBe("Recent Error Events");
    expect(saved[0]!.query).toBe('from events | where level = "error" | limit 50');
    expect(toastMocks.success).toHaveBeenCalledWith('Saved "Recent Error Events" to Queries library');
    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});
