// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ open, children }: { open?: boolean; children: ReactNode }) => (open ? <>{children}</> : null),
  SheetContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  SheetDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function trackCopyResetTimers() {
  const active = new Set<number>();
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);

  vi.spyOn(window, "setTimeout").mockImplementation(((
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ) => {
    const id = origSetTimeout(
      (...cbArgs: unknown[]) => {
        active.delete(id);
        if (typeof handler === "function") {
          handler(...cbArgs);
        }
      },
      timeout,
      ...args,
    );
    if (timeout === 1500) {
      active.add(id);
    }
    return id;
  }) as typeof window.setTimeout);

  vi.spyOn(window, "clearTimeout").mockImplementation(((id?: number) => {
    if (id !== undefined) active.delete(id);
    return origClearTimeout(id);
  }) as typeof window.clearTimeout);

  return () => active.size;
}

it("keeps the latest snippet copy indicator for its full timeout, then expires it and cleans up", async () => {
  vi.useFakeTimers();
  const getCopyTimerCount = trackCopyResetTimers();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  const view = render(
    <QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />,
  );
  const copyButtons = Array.from(document.querySelectorAll("button")).filter((button) =>
    button.querySelector(".lucide-copy") || button.querySelector(".lucide-check"),
  );

  await act(async () => {
    fireEvent.click(copyButtons[0]);
    await Promise.resolve();
  });
  vi.advanceTimersByTime(1000);
  await act(async () => {
    fireEvent.click(copyButtons[1]);
    await Promise.resolve();
  });
  vi.advanceTimersByTime(600);
  expect(copyButtons[1].querySelector(".lucide-check")).toBeTruthy();
  act(() => vi.advanceTimersByTime(899));
  expect(copyButtons[1].querySelector(".lucide-check")).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(copyButtons[1].querySelector(".lucide-check")).toBeFalsy();

  view.unmount();
  expect(getCopyTimerCount()).toBe(0);
});
