// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";
import { useAppStore } from "@/stores/app.store";
import { queryClient, scopedQueryKey } from "@/lib/query-client";
import { isSidebarToggleShortcut } from "@/lib/ui-utils";

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ isSuccess: true, data: { status: "ok" } }),
}));

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
  useAppStore.setState({
    activeCollector: "",
    recentCollectors: [],
    activeEnvironment: "all",
    sidebarCollapsed: false,
    queryScopeRevision: 0,
  });
});

afterEach(() => {
  cleanup();
});

describe("Desktop context bar and collapsible sidebar", () => {
  it("renders a 44px desktop context bar with route title, tenancy controls, and Cmd+K trigger", () => {
    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <AppShell>
          <div>Explore Body</div>
        </AppShell>
      </MemoryRouter>,
    );

    const bar = screen.getByTestId("desktop-context-bar");
    expect(bar.className).toContain("h-11");
    expect(bar.className).toContain("lg:flex");
    expect(screen.getByTestId("desktop-context-title").textContent).toBe("Explore");
    expect(screen.getByTestId("environment-selector-trigger").textContent).toContain("All");
    expect(screen.getByTestId("environment-selector-trigger").getAttribute("data-scoped")).toBe("false");
    expect(screen.getByTestId("collector-selector-trigger").textContent).toContain("default");
    expect(screen.getByTestId("collector-selector-trigger").getAttribute("data-scoped")).toBe("false");
    expect(screen.getByRole("button", { name: "Open command menu" })).toBeTruthy();
  });

  it("switches environment from the top bar, clears scoped queries, and emphasizes scoped state", () => {
    const scopeKey = scopedQueryKey(0, "events");
    queryClient.setQueryData(scopeKey, [{ id: "stale" }]);

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <AppShell>
          <div>Explore Body</div>
        </AppShell>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("environment-selector-trigger"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Production" }));

    expect(useAppStore.getState().activeEnvironment).toBe("production");
    expect(useAppStore.getState().queryScopeRevision).toBe(1);
    expect(queryClient.getQueryData(scopeKey)).toBeUndefined();
    expect(screen.getByTestId("environment-selector-trigger").textContent).toContain("Production");
    expect(screen.getByTestId("environment-selector-trigger").getAttribute("data-scoped")).toBe("true");
  });

  it("switches collector via popover input, tracks recent collectors, clears back to default, and invalidates scope cache", () => {
    const scopeKey = scopedQueryKey(0, "traces");
    queryClient.setQueryData(scopeKey, [{ id: "stale-trace" }]);

    render(
      <MemoryRouter initialEntries={["/traces"]}>
        <AppShell>
          <div>Traces Body</div>
        </AppShell>
      </MemoryRouter>,
    );

    // Open collector popover and apply a collector ID
    fireEvent.click(screen.getByTestId("collector-selector-trigger"));
    const input = screen.getByLabelText("Collector ID") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  edge-us-east  " } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(useAppStore.getState().activeCollector).toBe("edge-us-east");
    expect(useAppStore.getState().recentCollectors).toEqual(["edge-us-east"]);
    expect(useAppStore.getState().queryScopeRevision).toBe(1);
    expect(queryClient.getQueryData(scopeKey)).toBeUndefined();
    expect(screen.getByTestId("collector-selector-trigger").textContent).toContain("edge-us-east");
    expect(screen.getByTestId("collector-selector-trigger").getAttribute("data-scoped")).toBe("true");

    // Reopen popover, clear to default
    fireEvent.click(screen.getByTestId("collector-selector-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(useAppStore.getState().activeCollector).toBe("");
    expect(screen.getByTestId("collector-selector-trigger").textContent).toContain("default");
    expect(screen.getByTestId("collector-selector-trigger").getAttribute("data-scoped")).toBe("false");

    // Reopen popover and pick from recent collectors
    fireEvent.click(screen.getByTestId("collector-selector-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "edge-us-east" }));
    expect(useAppStore.getState().activeCollector).toBe("edge-us-east");
  });

  it("toggles desktop sidebar between 224px and 56px via button and Cmd/Ctrl+B, with accessible labels on collapsed icons", () => {
    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <AppShell>
          <input aria-label="Editor input" />
        </AppShell>
      </MemoryRouter>,
    );

    const aside = document.querySelector("aside")!;
    const content = screen.getByTestId("app-shell-content");
    expect(aside.className).toContain("lg:w-56");
    expect(content.className).toContain("lg:ml-56");

    // Click collapse toggle button
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(useAppStore.getState().sidebarCollapsed).toBe(true);
    expect(aside.className).toContain("lg:w-14");
    expect(content.className).toContain("lg:ml-14");

    // Collapsed nav links expose aria-label, title, and focus ring classes
    const exploreLink = screen.getByRole("link", { name: "Explore" });
    expect(exploreLink.getAttribute("aria-label")).toBe("Explore");
    expect(exploreLink.getAttribute("title")).toBe("Explore");
    expect(exploreLink.className).toContain("focus-visible:ring-2");

    // Cmd/Ctrl+B inside an input is ignored
    const input = screen.getByLabelText("Editor input");
    fireEvent.keyDown(input, { key: "b", ctrlKey: true });
    expect(useAppStore.getState().sidebarCollapsed).toBe(true);

    // Cmd/Ctrl+B outside inputs expands sidebar back
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(useAppStore.getState().sidebarCollapsed).toBe(false);
    expect(aside.className).toContain("lg:w-56");
    expect(content.className).toContain("lg:ml-56");
  });

  it("ignores Cmd/Ctrl+B inside Monaco editor containers", () => {
    const monacoWrapper = document.createElement("div");
    monacoWrapper.className = "monaco-editor";
    const inner = document.createElement("div");
    monacoWrapper.appendChild(inner);
    document.body.appendChild(monacoWrapper);

    expect(
      isSidebarToggleShortcut({
        key: "b",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        target: inner,
      }),
    ).toBe(false);

    document.body.removeChild(monacoWrapper);
  });

  it("executes Toggle Sidebar and environment switch commands from CommandMenu via keyboard", async () => {
    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <AppShell>
          <div>Explore Body</div>
        </AppShell>
      </MemoryRouter>,
    );

    // Open CommandMenu via Cmd+K button in top bar
    fireEvent.click(screen.getByRole("button", { name: "Open command menu" }));
    const combobox = await screen.findByRole("combobox");

    // Filter for "production" and press Enter
    fireEvent.change(combobox, { target: { value: "production" } });
    fireEvent.keyDown(combobox, { key: "Enter" });
    expect(useAppStore.getState().activeEnvironment).toBe("production");

    // Open CommandMenu via keyboard shortcut, filter for "sidebar", press Enter
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const combobox2 = await screen.findByRole("combobox");
    fireEvent.change(combobox2, { target: { value: "sidebar" } });
    fireEvent.keyDown(combobox2, { key: "Enter" });
    expect(useAppStore.getState().sidebarCollapsed).toBe(true);
  });

  it("preserves mobile off-canvas drawer toggle and Escape key dismissal", async () => {
    useAppStore.setState({ sidebarCollapsed: true });

    render(
      <MemoryRouter initialEntries={["/explore"]}>
        <AppShell>
          <div>Explore Body</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    const dialog = await screen.findByRole("dialog", { name: "Navigation" });
    expect(dialog.id).toBe("mobile-navigation-drawer");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
    });
  });
});
