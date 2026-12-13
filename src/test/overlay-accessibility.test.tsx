// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { SpanDetailPanel } from "@/components/traces/SpanDetailPanel";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { AppShell } from "@/components/layout/app-shell";
import { CommandMenu } from "@/components/layout/command-menu";
import { CommandMenuProvider, useCommandMenu } from "@/components/layout/command-menu-context";
import type { TraceSpan } from "@/lib/traces/trace-builder";

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ isSuccess: true, data: { status: "ok" } }),
}));

afterEach(cleanup);

describe("Sheet and Dialog accessibility", () => {
  it("wires aria-labelledby and aria-describedby, exposes a 32x32px close button, and manages focus", async () => {
    render(
      <Sheet>
        <SheetTrigger>Open details</SheetTrigger>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Trace Details</SheetTitle>
            <SheetDescription>Inspect span timings and metadata.</SheetDescription>
          </SheetHeader>
          <button type="button">Inspect payload</button>
        </SheetContent>
      </Sheet>,
    );

    const trigger = screen.getByRole("button", { name: "Open details" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Trace Details" });
    const titleId = dialog.getAttribute("aria-labelledby");
    const descriptionId = dialog.getAttribute("aria-describedby");

    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe("Trace Details");
    expect(descriptionId).toBeTruthy();
    expect(document.getElementById(descriptionId!)?.textContent).toBe(
      "Inspect span timings and metadata.",
    );

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton.className).toContain("h-8");
    expect(closeButton.className).toContain("w-8");
    expect(closeButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("renders DialogContent close button at 32x32px with aria-hidden icon", () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Action</DialogTitle>
            <DialogDescription>Dialog body</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton.className).toContain("h-8");
    expect(closeButton.className).toContain("w-8");
    expect(closeButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("Detail drawers accessible naming", () => {
  it("gives SpanDetailPanel an accessible name via SheetTitle", () => {
    const span = {
      span_id: "span-1",
      trace_id: "trace-1",
      name: "GET /api/v1/orders",
      service: "checkout",
      service_color: "#7c3aed",
      duration_ms: 42.5,
      start_offset_ms: 10,
      timestamp: "2026-12-11T10:00:00Z",
      kind: "server",
      outcome: "ok",
      attrs: {},
    } as unknown as TraceSpan;

    render(<SpanDetailPanel span={span} open onOpenChange={() => {}} />);

    const dialog = screen.getByRole("dialog", { name: "GET /api/v1/orders" });
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
  });

  it("gives EventDetailDrawer an accessible name via SheetTitle", () => {
    render(
      <EventDetailDrawer
        event={{
          event_id: "evt-123",
          event: "payment.authorized",
          service: "payments",
          level: "info",
          timestamp: "2026-12-11T10:00:00Z",
        }}
        open
        onOpenChange={() => {}}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "payment.authorized" });
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
  });
});

describe("AppShell mobile navigation drawer", () => {
  it("unmounts mobile drawer when closed, opens labeled modal dialog, closes on Escape, and restores focus", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <AppShell>
            <div>Page content</div>
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const toggle = screen.getByRole("button", { name: "Toggle sidebar" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe("mobile-navigation-drawer");
    expect(screen.queryByRole("dialog")).toBeNull();

    toggle.focus();
    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const dialog = await screen.findByRole("dialog", { name: "Navigation" });
    expect(dialog.id).toBe("mobile-navigation-drawer");

    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(toggle);
    });
  });

  it("closes the mobile drawer when navigating to another route", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <AppShell>
            <div>Page content</div>
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const toggle = screen.getByRole("button", { name: "Toggle sidebar" });
    fireEvent.click(toggle);

    const dialog = await screen.findByRole("dialog", { name: "Navigation" });
    const tracesLinks = screen.getAllByRole("link", { name: "Traces" });
    const drawerTracesLink = tracesLinks.find((link) => dialog.contains(link));
    expect(drawerTracesLink).toBeTruthy();

    fireEvent.click(drawerTracesLink!);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
    });
  });
});

describe("CommandMenu keyboard and focus accessibility", () => {
  function OpenMenuTrigger() {
    const { openMenu } = useCommandMenu();
    return (
      <button type="button" onClick={openMenu}>
        Launch command menu
      </button>
    );
  }

  it("shows visible focus ring on combobox input, updates aria-activedescendant, and excludes options from Tab order", async () => {
    render(
      <MemoryRouter>
        <CommandMenuProvider>
          <OpenMenuTrigger />
          <CommandMenu />
        </CommandMenuProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Launch command menu" }));

    const combobox = await screen.findByRole("combobox");
    expect(combobox.className).toContain("focus-visible:ring-2");
    expect(combobox.className).not.toContain("focus-visible:ring-0");
    expect(combobox.getAttribute("aria-activedescendant")).toBe("command-option-overview");

    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(combobox.getAttribute("aria-activedescendant")).toBe("command-option-explore");

    const listbox = screen.getByRole("listbox");
    expect(listbox.getAttribute("tabindex")).toBe("-1");

    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(option.getAttribute("tabindex")).toBe("-1");
    }
  });
});
