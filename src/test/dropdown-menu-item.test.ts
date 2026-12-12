// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

afterEach(() => {
  cleanup();
});

function renderMenu(options?: {
  onFirstClick?: React.MouseEventHandler<HTMLDivElement>;
  onFirstKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  onSecondClick?: React.MouseEventHandler<HTMLDivElement>;
  withLabelAndSeparator?: boolean;
}) {
  return render(
    React.createElement(
      DropdownMenu,
      null,
      React.createElement(DropdownMenuTrigger, { id: "actions-trigger" }, "Actions"),
      React.createElement(
        DropdownMenuContent,
        { align: "end" },
        options?.withLabelAndSeparator
          ? React.createElement(DropdownMenuLabel, null, "Menu Label")
          : null,
        options?.withLabelAndSeparator ? React.createElement(DropdownMenuSeparator, null) : null,
        React.createElement(
          DropdownMenuItem,
          { onClick: options?.onFirstClick, onKeyDown: options?.onFirstKeyDown },
          "First Item",
        ),
        React.createElement(
          DropdownMenuItem,
          { onClick: options?.onSecondClick },
          "Second Item",
        ),
      ),
    ),
  );
}

describe("DropdownMenu keyboard, focus, and ARIA semantics", () => {
  it("closes the menu on click and calls the consumer onClick", async () => {
    const onFirstClick = vi.fn();
    renderMenu({ onFirstClick });

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });

    fireEvent.click(firstItem);

    expect(onFirstClick).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("activates the menu item on Enter, calling consumer onClick and onKeyDown, and closes the menu", async () => {
    const onFirstClick = vi.fn();
    const onFirstKeyDown = vi.fn();
    renderMenu({ onFirstClick, onFirstKeyDown });

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(trigger);

    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });
    act(() => {
      firstItem.focus();
    });

    fireEvent.keyDown(firstItem, { key: "Enter" });

    expect(onFirstKeyDown).toHaveBeenCalledOnce();
    expect(onFirstClick).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("activates the menu item on Space, calling consumer onClick and onKeyDown, and closes the menu", async () => {
    const onFirstClick = vi.fn();
    const onFirstKeyDown = vi.fn();
    renderMenu({ onFirstClick, onFirstKeyDown });

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(trigger);

    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });
    act(() => {
      firstItem.focus();
    });

    fireEvent.keyDown(firstItem, { key: " " });
    fireEvent.keyUp(firstItem, { key: " " });

    expect(onFirstKeyDown).toHaveBeenCalledOnce();
    expect(onFirstClick).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("forwards non-activation keys to the consumer without closing the menu", async () => {
    const onFirstKeyDown = vi.fn();
    renderMenu({ onFirstKeyDown });

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });
    act(() => {
      firstItem.focus();
    });

    fireEvent.keyDown(firstItem, { key: "x" });

    expect(onFirstKeyDown).toHaveBeenCalledOnce();
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("uses roving tabindex across menu items with ArrowDown and ArrowUp navigation", async () => {
    renderMenu();

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const items = await screen.findAllByRole("menuitem");
    expect(items).toHaveLength(2);

    await waitFor(() => {
      expect(items[0].getAttribute("tabindex")).toBe("0");
      expect(items[1].getAttribute("tabindex")).toBe("-1");
    });

    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    await waitFor(() => {
      expect(items[0].getAttribute("tabindex")).toBe("-1");
      expect(items[1].getAttribute("tabindex")).toBe("0");
    });

    fireEvent.keyDown(items[1], { key: "ArrowUp" });
    await waitFor(() => {
      expect(items[0].getAttribute("tabindex")).toBe("0");
      expect(items[1].getAttribute("tabindex")).toBe("-1");
    });
  });

  it("dismisses the menu on Escape and returns focus to the trigger", async () => {
    renderMenu();

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(trigger);
    await screen.findByRole("menu");

    fireEvent.keyDown(document.activeElement ?? trigger, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("dismisses the menu on Tab and advances focus to the next control", async () => {
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          DropdownMenu,
          null,
          React.createElement(DropdownMenuTrigger, { id: "tab-trigger" }, "Actions"),
          React.createElement(
            DropdownMenuContent,
            null,
            React.createElement(DropdownMenuItem, null, "First Item"),
          ),
        ),
        React.createElement("button", { type: "button" }, "Next Control"),
      ),
    );

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });
    const nextControl = screen.getByRole("button", { name: "Next Control" });

    // In a real browser, pressing Tab from the active menu item moves focus to
    // Base UI's trailing inside focus guard, which closes the menu and moves
    // focus to the next tabbable element after the trigger.
    const insideGuards = document.querySelectorAll<HTMLElement>(
      '[data-base-ui-focus-guard][data-type="inside"]',
    );
    const trailingGuard = insideGuards[insideGuards.length - 1];
    expect(trailingGuard).toBeTruthy();

    act(() => {
      firstItem.focus();
    });
    fireEvent.keyDown(firstItem, { key: "Tab" });
    act(() => {
      trailingGuard.focus();
    });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(nextControl);
    });
  });

  it("sets aria-labelledby on the menu, role=separator on separators, and associates group labels", async () => {
    renderMenu({ withLabelAndSeparator: true });

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu");
    expect(menu.getAttribute("aria-labelledby")).toBe(trigger.id);

    const separator = screen.getByRole("separator");
    expect(separator).toBeTruthy();

    const group = screen.getByRole("group");
    const label = screen.getByText("Menu Label");
    expect(label.id).toBeTruthy();
    expect(group.getAttribute("aria-labelledby")).toBe(label.id);
  });

  it("still toggles and closes cleanly when consumer onClick calls preventDefault (EventDataGrid pattern)", async () => {
    const toggleColumn = vi.fn();
    renderMenu({
      onFirstClick: (e) => {
        e.preventDefault();
        toggleColumn("timestamp");
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const firstItem = await screen.findByRole("menuitem", { name: "First Item" });
    act(() => {
      firstItem.focus();
    });

    fireEvent.keyDown(firstItem, { key: "Enter" });

    expect(toggleColumn).toHaveBeenCalledWith("timestamp");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("does not steal focus from a Dialog opened by activating a menu item", async () => {
    function MenuWithDialog() {
      const [open, setOpen] = React.useState(false);
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          DropdownMenu,
          null,
          React.createElement(DropdownMenuTrigger, null, "Dashboards"),
          React.createElement(
            DropdownMenuContent,
            { align: "start" },
            React.createElement(
              DropdownMenuItem,
              { onClick: () => setOpen(true) },
              "Create New Dashboard",
            ),
          ),
        ),
        React.createElement(
          Dialog,
          { open, onOpenChange: setOpen },
          React.createElement(
            DialogContent,
            null,
            React.createElement(DialogTitle, null, "Create New Dashboard"),
            React.createElement("input", { "aria-label": "Dashboard title" }),
          ),
        ),
      );
    }

    render(React.createElement(MenuWithDialog));

    const trigger = screen.getByRole("button", { name: "Dashboards" });
    fireEvent.click(trigger);

    const createItem = await screen.findByRole("menuitem", { name: "Create New Dashboard" });
    act(() => {
      createItem.focus();
    });
    fireEvent.keyDown(createItem, { key: "Enter" });

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(trigger);
    });
  });
});
