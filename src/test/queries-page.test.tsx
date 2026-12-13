// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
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
      aria-label={options?.ariaLabel ?? "LQL Query"}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

import QueriesPage from "@/pages/queries";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useQueryStore } from "@/stores/query.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";

const initialDashboardState = useDashboardStore.getState();

function renderQueriesPage() {
  return render(
    <MemoryRouter initialEntries={["/queries"]}>
      <QueriesPage />
    </MemoryRouter>
  );
}

describe("QueriesPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
    toastSuccess.mockClear();
    toastError.mockClear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
  });

  it("renders empty state with Open Explore link and Save Query trigger", () => {
    renderQueriesPage();

    expect(screen.getByText("No saved queries yet")).toBeTruthy();
    const exploreLink = screen.getByRole("link", { name: /Open Explore/i });
    expect(exploreLink.getAttribute("href")).toBe("/explore");

    const saveButtons = screen.getAllByRole("button", { name: /Save Query/i });
    expect(saveButtons.length).toBeGreaterThanOrEqual(2);
  });

  it("creates, edits, and deletes saved queries without mutating useDashboardStore", () => {
    const panelsBefore = structuredClone(
      useDashboardStore.getState().getActiveDashboard()!.panels
    );

    renderQueriesPage();

    // Create a query via dialog
    fireEvent.click(screen.getAllByRole("button", { name: /Save Query/i })[0]);
    fireEvent.change(screen.getByLabelText(/Query Name/i), {
      target: { value: "Production Error Spike" },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: "Errors grouped by service" },
    });
    fireEvent.change(screen.getByLabelText(/Tags/i), {
      target: { value: "errors, prod" },
    });
    fireEvent.change(screen.getByLabelText(/LQL Query/i), {
      target: { value: 'from events | where level = "error"' },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save Query$/i }));

    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(screen.getByText("Production Error Spike")).toBeTruthy();
    expect(useDashboardStore.getState().getActiveDashboard()!.panels).toEqual(
      panelsBefore
    );

    // Edit the query inline in dialog
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Production Error Spike" })
    );
    fireEvent.change(screen.getByLabelText(/Query Name/i), {
      target: { value: "Critical Error Spike" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(screen.getByText("Critical Error Spike")).toBeTruthy();
    expect(useDashboardStore.getState().getActiveDashboard()!.panels).toEqual(
      panelsBefore
    );

    // Delete the query (requires confirmation)
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Critical Error Spike" })
    );
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));

    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);
    expect(useDashboardStore.getState().getActiveDashboard()!.panels).toEqual(
      panelsBefore
    );
  });

  it("filters by text and tag pills and links Run to /explore?q=...", () => {
    useSavedQueriesStore.getState().addQuery({
      name: "Slow Checkout Routes",
      description: "P95 latency by route",
      query: 'from events | where route != "" | summarize p95(duration_ms) by route',
      tags: ["latency", "http"],
    });
    useSavedQueriesStore.getState().addQuery({
      name: "Production Error Spike",
      description: "Error and fatal events",
      query: 'from events | where level = "error"',
      tags: ["errors"],
    });

    renderQueriesPage();

    // Run link points to encoded query
    const runLinks = screen.getAllByRole("link", { name: /Run/i });
    expect(runLinks[0].getAttribute("href")).toBe(
      `/explore?q=${encodeURIComponent('from events | where level = "error"')}`
    );

    // Filter by tag
    fireEvent.click(screen.getByRole("button", { name: "latency" }));
    expect(screen.getByText("Slow Checkout Routes")).toBeTruthy();
    expect(screen.queryByText("Production Error Spike")).toBeNull();

    // Reset tag to All and filter by search
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("Filter saved queries"), {
      target: { value: "fatal" },
    });
    expect(screen.getByText("Production Error Spike")).toBeTruthy();
    expect(screen.queryByText("Slow Checkout Routes")).toBeNull();
  });

  it("promotes a saved query to the active dashboard only when Add to Dashboard is clicked", () => {
    const activeDashboard = useDashboardStore.getState().getActiveDashboard()!;
    const initialPanelCount = activeDashboard.panels.length;

    useSavedQueriesStore.getState().addQuery({
      name: "HTTP 5xx Breakdown",
      description: "Server errors in 5m bins",
      query: "from events | where status_code >= 500",
      tags: ["http"],
    });

    renderQueriesPage();

    fireEvent.click(screen.getByRole("button", { name: /Add to Dashboard/i }));

    const updatedPanels = useDashboardStore.getState().getActiveDashboard()!.panels;
    expect(updatedPanels).toHaveLength(initialPanelCount + 1);
    const addedPanel = updatedPanels[updatedPanels.length - 1];
    expect(addedPanel.title).toBe("HTTP 5xx Breakdown");
    expect(addedPanel.type).toBe("table");
    expect(addedPanel.query).toBe("from events | where status_code >= 500");
    expect(toastSuccess).toHaveBeenCalledWith(
      `Added "HTTP 5xx Breakdown" to ${activeDashboard.title}`
    );
  });

  it("opens a new Explore tab when clicking Run while the active tab is modified or pinned", () => {
    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Query 1",
          query: 'from events | where service = "checkout"',
          isPinned: false,
        },
      ],
      activeTabId: "tab-1",
    });

    useSavedQueriesStore.getState().addQuery({
      name: "Error Spike",
      description: "Errors",
      query: 'from events | where level = "error"',
      tags: ["errors"],
    });

    renderQueriesPage();

    fireEvent.click(screen.getByRole("link", { name: /Run/i }));
    const afterModified = useQueryStore.getState();
    expect(afterModified.tabs).toHaveLength(2);
    expect(afterModified.tabs[0]!.query).toBe('from events | where service = "checkout"');
    expect(afterModified.getActiveQuery()).toBe('from events | where level = "error"');

    // Also protects pinned default tabs
    useQueryStore.setState({
      tabs: [
        {
          id: "tab-pinned",
          title: "Pinned Default",
          query: "from events | limit 100",
          isPinned: true,
        },
      ],
      activeTabId: "tab-pinned",
    });

    fireEvent.click(screen.getByRole("link", { name: /Run/i }));
    const afterPinned = useQueryStore.getState();
    expect(afterPinned.tabs).toHaveLength(2);
    expect(afterPinned.tabs[0]!.isPinned).toBe(true);
    expect(afterPinned.getActiveQuery()).toBe('from events | where level = "error"');
  });

  it("cancels deletion without removing the query and supports expanding and copying multi-line queries", async () => {
    const multiLine =
      'from events\n| where level = "error" or level = "fatal"\n| summarize event_count = count() by service\n| sort event_count desc';
    useSavedQueriesStore.getState().addQuery({
      name: "Multi-line Errors",
      description: "Long query",
      query: multiLine,
      tags: ["errors"],
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderQueriesPage();

    // Cancel delete keeps query intact
    fireEvent.click(screen.getByRole("button", { name: "Delete Multi-line Errors" }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);

    // Expand & collapse multi-line query
    const expandBtn = screen.getByRole("button", { name: /Expand query/i });
    fireEvent.click(expandBtn);
    expect(screen.getByRole("button", { name: /Collapse query/i })).toBeTruthy();

    // Copy query
    fireEvent.click(screen.getByRole("button", { name: "Copy Multi-line Errors" }));
    expect(writeText).toHaveBeenCalledWith(multiLine);
  });
});
