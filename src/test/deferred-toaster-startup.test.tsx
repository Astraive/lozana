// @vitest-environment jsdom
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { DeferredToaster } from "@/app/app";

function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("DeferredToaster startup notifications", () => {
  const originalRequestIdleCallback = window.requestIdleCallback;
  const originalCancelIdleCallback = window.cancelIdleCallback;

  beforeEach(() => {
    stubMatchMedia();
    toast.dismiss();
  });

  afterEach(() => {
    toast.dismiss();
    cleanup();
    Object.defineProperty(window, "requestIdleCallback", {
      writable: true,
      configurable: true,
      value: originalRequestIdleCallback,
    });
    Object.defineProperty(window, "cancelIdleCallback", {
      writable: true,
      configurable: true,
      value: originalCancelIdleCallback,
    });
  });

  it("replays startup toasts emitted before DeferredToaster mounts", async () => {
    let idleCallback: IdleRequestCallback | null = null;
    Object.defineProperty(window, "requestIdleCallback", {
      writable: true,
      configurable: true,
      value: vi.fn((cb: IdleRequestCallback) => {
        idleCallback = cb;
        return 1;
      }),
    });
    Object.defineProperty(window, "cancelIdleCallback", {
      writable: true,
      configurable: true,
      value: vi.fn(),
    });

    function StartupNotifier() {
      useEffect(() => {
        toast.error("Collector unreachable on startup", {
          description: "Retrying connection in background",
        });
        toast.success("Workspace preferences loaded");
      }, []);
      return <div>App content</div>;
    }

    render(
      <ThemeProvider>
        <StartupNotifier />
        <DeferredToaster />
      </ThemeProvider>,
    );

    // Before idle callback fires, DeferredToaster has not mounted yet
    expect(screen.queryByText("Collector unreachable on startup")).toBeNull();
    expect(idleCallback).not.toBeNull();

    // Trigger deferred mount
    await act(async () => {
      idleCallback?.({ didTimeout: false, timeRemaining: () => 50 });
    });

    // Both startup notifications should be replayed and rendered with metadata intact
    const errorTitle = await screen.findByText(
      "Collector unreachable on startup",
      {},
      { timeout: 5000 },
    );
    expect(screen.getByText("Retrying connection in background")).toBeTruthy();
    expect(errorTitle.closest("[data-sonner-toast]")?.getAttribute("data-type")).toBe("error");

    const successTitle = await screen.findByText("Workspace preferences loaded");
    expect(successTitle.closest("[data-sonner-toast]")?.getAttribute("data-type")).toBe("success");
  });

  it("does not replay startup toasts that were dismissed before DeferredToaster mounts", async () => {
    let idleCallback: IdleRequestCallback | null = null;
    Object.defineProperty(window, "requestIdleCallback", {
      writable: true,
      configurable: true,
      value: vi.fn((cb: IdleRequestCallback) => {
        idleCallback = cb;
        return 2;
      }),
    });
    Object.defineProperty(window, "cancelIdleCallback", {
      writable: true,
      configurable: true,
      value: vi.fn(),
    });

    const dismissedId = toast.info("Transient startup banner");
    toast.dismiss(dismissedId);
    toast.warning("Persistent startup warning");

    render(
      <ThemeProvider>
        <DeferredToaster />
      </ThemeProvider>,
    );

    await act(async () => {
      idleCallback?.({ didTimeout: false, timeRemaining: () => 50 });
    });

    const warningTitle = await screen.findByText(
      "Persistent startup warning",
      {},
      { timeout: 5000 },
    );
    expect(warningTitle.closest("[data-sonner-toast]")?.getAttribute("data-type")).toBe("warning");
    expect(screen.queryByText("Transient startup banner")).toBeNull();
  });
});
