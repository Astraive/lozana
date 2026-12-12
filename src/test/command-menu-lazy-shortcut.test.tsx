// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ isSuccess: true, data: { status: "ok" } }),
}));

afterEach(cleanup);

describe("AppShell lazy CommandMenu", () => {
  it("does not mount CommandMenu initially and opens it on Ctrl+K", async () => {
    render(
      <MemoryRouter>
        <AppShell>
          <div>Main content</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("combobox")).toBeNull();

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    const combobox = await screen.findByRole("combobox", {}, { timeout: 5000 });
    expect(combobox).toBeTruthy();

    // Keyboard navigation works inside the lazily loaded CommandMenu
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(combobox.getAttribute("aria-activedescendant")).toBe("command-option-explore");

    // Pressing Escape closes the menu
    fireEvent.keyDown(combobox, { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("opens CommandMenu when clicking the sidebar search trigger", async () => {
    render(
      <MemoryRouter>
        <AppShell>
          <div>Main content</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("combobox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /to search/i }));

    expect(await screen.findByRole("combobox")).toBeTruthy();
  });
});
