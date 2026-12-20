// @vitest-environment jsdom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
}));

vi.mock("@/lib/hooks", () => ({
  queryEventsKey: (...args: unknown[]) => ["events", "lql", ...args],
  useQueryEvents: () => ({
    data: { columns: ["timestamp", "service"], rows: [], duration_ms: 4 },
    isLoading: false,
    isFetching: false,
    isSuccess: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useInfiniteQueryEvents: () => ({
    data: {
      pages: [
        {
          columns: ["timestamp", "service"],
          rows: [],
          duration_ms: 4,
          has_more: false,
          truncated: false,
          next_cursor: "",
        },
      ],
      pageParams: [""],
    },
    isLoading: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isSuccess: false,
    isError: false,
    error: null,
  }),
  useCollectorSchema: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
    options,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    options?: { ariaLabel?: string };
  }) => (
    <textarea
      aria-label={options?.ariaLabel ?? "LQL Monaco Editor"}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

import QueriesPage from "@/pages/queries";
import ExplorePage from "@/pages/explore";
import { useQueryStore } from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";

const initialQueryState = {
  tabs: [{ id: "tab-1", title: "Query 1", query: 'from events | where level = "error" | limit 50' }],
  activeTabId: "tab-1",
  history: [],
  savedQueries: [],
};

const initialDashboardState = useDashboardStore.getState();

beforeEach(() => {
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
  window.localStorage.clear();
  useQueryStore.setState(initialQueryState);
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState(initialDashboardState, true);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  useQueryStore.setState(initialQueryState);
  useSavedQueriesStore.setState({ queries: [] });
  useDashboardStore.setState(initialDashboardState, true);
  vi.clearAllMocks();
});

describe("QueriesPage", () => {
  it("shows empty state with Explore link on a fresh session instead of preset dashboard panels", () => {
    expect(useDashboardStore.getState().getActiveDashboard()?.panels.length).toBeGreaterThan(0);

    render(
      <MemoryRouter initialEntries={["/queries"]}>
        <QueriesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("No saved queries yet")).toBeTruthy();
    const exploreLink = screen.getByRole("link", { name: /Open Explore/i });
    expect(exploreLink.getAttribute("href")).toBe("/explore");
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
    const saveButtons = screen.getAllByRole("button", { name: /Save Query/i });
    fireEvent.click(saveButtons[0]!);

    fireEvent.change(screen.getByLabelText("Query Name"), {
      target: { value: "Checkout 5xx Errors" },
    });
    fireEvent.change(screen.getByLabelText("LQL Query"), {
      target: { value: 'from events | where service = "checkout" and status_code >= 500' },
    });
    const submitButtons = screen.getAllByRole("button", { name: /^Save Query$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]!);

    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(toastMocks.success).toHaveBeenCalledWith('Saved query "Checkout 5xx Errors"');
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

    expect(useSavedQueriesStore.getState().queries[0]!.name).toBe("Checkout 5xx by Route");
    expect(toastMocks.success).toHaveBeenCalledWith('Updated saved query "Checkout 5xx by Route"');

    // Run link points to /explore with encoded query
    const runLink = screen.getByRole("link", { name: /Run/i });
    expect(runLink.getAttribute("href")).toBe(
      `/explore?q=${encodeURIComponent('from events | where service = "checkout" and status_code >= 500')}`
    );

    // Delete saved query (requires confirmation)
    fireEvent.click(screen.getByRole("button", { name: "Delete Checkout 5xx by Route" }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);
    expect(toastMocks.success).toHaveBeenCalledWith('Deleted saved query "Checkout 5xx by Route"');

    // Dashboards remained completely untouched
    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});

describe("ExplorePage Save Query action", () => {
  it("opens Save Query dialog pre-filled with active tab query, validates inputs, and saves to useSavedQueriesStore without mutating dashboards", () => {
    const dashboardsBefore = structuredClone(useDashboardStore.getState().dashboards);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Query/i }));

    const nameInput = screen.getByLabelText("Query Name") as HTMLInputElement;
    const editors = screen.getAllByLabelText("LQL Query") as HTMLTextAreaElement[];
    const queryInput = editors[editors.length - 1]!;
    const submitButtons = screen.getAllByRole("button", { name: /^Save Query$/i }) as HTMLButtonElement[];
    const submitButton = submitButtons[submitButtons.length - 1]!;

    expect(queryInput.value).toBe('from events | where level = "error" | limit 50');
    expect(nameInput.value).toBe("");
    expect(submitButton.disabled).toBe(true);

    // Whitespace-only name disables submit
    fireEvent.change(nameInput, { target: { value: "   " } });
    expect(submitButton.disabled).toBe(true);

    // Valid name enables submit
    fireEvent.change(nameInput, { target: { value: "Recent Error Events" } });
    expect(submitButton.disabled).toBe(false);

    // Empty query disables submit
    fireEvent.change(queryInput, { target: { value: "   " } });
    expect(submitButton.disabled).toBe(true);

    // Restore valid query and submit
    fireEvent.change(queryInput, {
      target: { value: 'from events | where level = "error" | limit 50' },
    });
    fireEvent.click(submitButton);

    const saved = useSavedQueriesStore.getState().queries;
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toBe("Recent Error Events");
    expect(saved[0]!.query).toBe('from events | where level = "error" | limit 50');
    expect(toastMocks.success).toHaveBeenCalledWith('Saved query "Recent Error Events"');
    expect(useDashboardStore.getState().dashboards).toEqual(dashboardsBefore);
  });
});
