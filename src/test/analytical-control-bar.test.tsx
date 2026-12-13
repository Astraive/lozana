// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { useAppStore } from "@/stores/app.store";

vi.mock("@/components/layout/sidebar", () => ({
  Sidebar: () => <aside data-testid="sidebar" />,
  SidebarNavContent: () => <nav data-testid="sidebar-nav-content" />,
}));

vi.mock("@/components/layout/command-menu", () => ({
  CommandMenu: () => null,
}));

function LocationEcho() {
  const { pathname, search } = useLocation();
  return <div data-testid="location-echo">{`${pathname}${search}`}</div>;
}

function renderShell(initialEntry: string, queryClient?: QueryClient) {
  const client =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AppShell>
            <LocationEcho />
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  useAppStore.setState({
    timeRange: { type: "relative", preset: "1h" },
    autoRefreshInterval: 0,
    queryScopeRevision: 0,
  });
});

afterEach(() => {
  cleanup();
});

describe("Global analytical control bar in AppShell", () => {
  it.each(["/", "/errors", "/explore", "/traces", "/dashboards"])(
    "renders the analytical control bar on %s",
    (route) => {
      renderShell(route);
      expect(screen.getByTestId("analytical-control-bar")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Time range" })).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Auto-refresh interval" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Refresh telemetry" })).toBeTruthy();
    },
  );

  it.each(["/settings", "/alerts", "/collector"])(
    "hides the analytical control bar on non-analytical route %s",
    (route) => {
      renderShell(route);
      expect(screen.queryByTestId("analytical-control-bar")).toBeNull();
    },
  );

  it("updates store timeRange and URL ?range= when selecting a preset", () => {
    renderShell("/?q=test");

    fireEvent.click(screen.getByRole("combobox", { name: "Time range" }));
    fireEvent.click(screen.getByRole("option", { name: "Last 15m" }));

    expect(useAppStore.getState().timeRange).toEqual({ type: "relative", preset: "15m" });
    expect(screen.getByTestId("location-echo").textContent).toBe("/?q=test&range=15m");
  });

  it("syncs initial ?range= URL parameter into the store", async () => {
    renderShell("/errors?range=6h");

    await waitFor(() => {
      expect(useAppStore.getState().timeRange).toEqual({ type: "relative", preset: "6h" });
    });
    expect(screen.getByRole("combobox", { name: "Time range" }).textContent).toContain("Last 6h");
  });

  it("updates store autoRefreshInterval when selecting a refresh cadence", () => {
    renderShell("/");

    fireEvent.click(screen.getByRole("combobox", { name: "Auto-refresh interval" }));
    fireEvent.click(screen.getByRole("option", { name: "15s" }));

    expect(useAppStore.getState().autoRefreshInterval).toBe(15);
    expect(screen.getByRole("combobox", { name: "Auto-refresh interval" }).textContent).toContain("15s");
  });

  it("invalidates active analytical queries on manual refresh click", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();

    renderShell("/traces", client);
    fireEvent.click(screen.getByRole("button", { name: "Refresh telemetry" }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["scope", 0, "events"],
        refetchType: "active",
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["scope", 0, "traces"],
        refetchType: "active",
      });
    });
  });
});
