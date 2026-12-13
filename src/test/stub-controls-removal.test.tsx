// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ isSuccess: true, data: { status: "ok" } }),
  useQueryEvents: () => ({
    data: { columns: ["timestamp", "event_count"], rows: [] },
    isLoading: false,
    isFetching: false,
    error: null,
  }),
}));

import { Sidebar } from "@/components/layout/sidebar";
import { CommandMenu } from "@/components/layout/command-menu";
import { CommandMenuProvider } from "@/components/layout/command-menu-context";
import DashboardsPage from "@/pages/dashboards";
import { useDashboardStore } from "@/stores/dashboard.store";
import appSource from "@/app/app.tsx?raw";

const initialDashboardState = useDashboardStore.getState();

beforeEach(() => {
  const dashboard = useDashboardStore.getState().getActiveDashboard()!;
  useDashboardStore.setState({
    dashboards: [{ ...dashboard, id: "cleanup-test", title: "Cleanup Test", panels: [] }],
    activeDashboardId: "cleanup-test",
    variableValues: {},
  });
});

afterEach(() => {
  cleanup();
  useDashboardStore.setState(initialDashboardState, true);
});

describe("stub controls removal", () => {
  it("includes Alerts in the sidebar navigation pointing to /alerts", () => {
    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <CommandMenuProvider>
          <Sidebar open onClose={() => {}} />
        </CommandMenuProvider>
      </MemoryRouter>,
    );

    const alertsLink = screen.getByRole("link", { name: "Alerts" });
    expect(alertsLink).toBeTruthy();
    expect(alertsLink.getAttribute("href")).toBe("/alerts");
    expect(screen.getByRole("link", { name: "Dashboards" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Collector" })).toBeTruthy();
  });

  it("includes Alerts in the command palette and navigates to /alerts", async () => {
    function LocationDisplay() {
      const { pathname } = useLocation();
      return <div data-testid="pathname">{pathname}</div>;
    }

    render(
      <MemoryRouter initialEntries={["/"]}>
        <CommandMenuProvider>
          <Sidebar open onClose={() => {}} />
          <CommandMenu />
          <Routes>
            <Route path="*" element={<LocationDisplay />} />
          </Routes>
        </CommandMenuProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /to search/i }));
    expect(await screen.findByRole("combobox")).toBeTruthy();
    const alertsOption = screen.getByRole("option", { name: /alerts/i });
    expect(alertsOption).toBeTruthy();
    expect(screen.getByRole("option", { name: /dashboards/i })).toBeTruthy();

    fireEvent.click(alertsOption);
    await waitFor(() => {
      expect(screen.getByTestId("pathname").textContent).toBe("/alerts");
    });
  });

  it("routes /alerts to lazy-loaded AlertsPage in app routing", async () => {
    expect(appSource).toContain('import("@/pages/alerts")');
    expect(appSource).toContain('<Route path="/alerts" element={<AlertsPage />} />');
    expect(appSource).not.toContain('<Route path="/alerts" element={<Navigate to="/" replace />} />');

    function LocationDisplay() {
      const { pathname } = useLocation();
      return <div data-testid="pathname">{pathname}</div>;
    }

    render(
      <MemoryRouter initialEntries={["/alerts"]}>
        <Routes>
          <Route path="/alerts" element={<LocationDisplay />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pathname").textContent).toBe("/alerts");
    });
  });

  it("omits Edit Layout from the Dashboards header and removes isEditingLayout from store", () => {
    render(<DashboardsPage />);

    expect(screen.queryByRole("button", { name: /edit layout|finish editing/i })).toBeNull();
    expect(screen.getByRole("button", { name: /actions/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /add panel/i })).toBeTruthy();
    expect("isEditingLayout" in useDashboardStore.getState()).toBe(false);
    expect("setIsEditingLayout" in useDashboardStore.getState()).toBe(false);
  });
});
