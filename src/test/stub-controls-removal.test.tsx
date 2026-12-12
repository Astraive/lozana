// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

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
  it("omits Alerts from the sidebar navigation", () => {
    render(
      <MemoryRouter initialEntries={["/dashboards"]}>
        <CommandMenuProvider>
          <Sidebar open onClose={() => {}} />
        </CommandMenuProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("link", { name: /alerts/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboards" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Collector" })).toBeTruthy();
  });

  it("omits Alerts from the command palette", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <CommandMenuProvider>
          <Sidebar open onClose={() => {}} />
          <CommandMenu />
        </CommandMenuProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /to search/i }));
    expect(await screen.findByRole("combobox")).toBeTruthy();
    expect(screen.queryByRole("option", { name: /alerts/i })).toBeNull();
    expect(screen.getByRole("option", { name: /dashboards/i })).toBeTruthy();
  });

  it("redirects /alerts to / in app routing", async () => {
    expect(appSource).not.toContain('import("@/pages/alerts")');
    expect(appSource).toContain('<Route path="/alerts" element={<Navigate to="/" replace />} />');

    function LocationDisplay() {
      const { pathname } = useLocation();
      return <div data-testid="pathname">{pathname}</div>;
    }

    render(
      <MemoryRouter initialEntries={["/alerts"]}>
        <Routes>
          <Route path="/" element={<LocationDisplay />} />
          <Route path="/alerts" element={<Navigate to="/" replace />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pathname").textContent).toBe("/");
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
