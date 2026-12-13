// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";
import { toast } from "sonner";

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

function getCopyButtons() {
  return Array.from(document.querySelectorAll("button")).filter((button) =>
    button.querySelector(".lucide-copy") || button.querySelector(".lucide-check"),
  );
}

async function clickCopy(button: HTMLElement) {
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
}

function deferred<T>() {
  const { promise, resolve } = Promise.withResolvers<T>();
  return { promise, resolve };
}

function clickCopyWithoutWaiting(button: HTMLElement) {
  act(() => {
    fireEvent.click(button);
  });
}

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

it("ignores an earlier clipboard write that resolves after the latest copy", async () => {
  vi.useFakeTimers();
  const getCopyTimerCount = trackCopyResetTimers();
  const writeA = deferred<void>();
  const writeB = deferred<void>();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockReturnValueOnce(writeA.promise).mockReturnValueOnce(writeB.promise) },
  });
  const success = vi.spyOn(toast, "success");
  render(
    <QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />,
  );
  const [buttonA, buttonB] = getCopyButtons();

  clickCopyWithoutWaiting(buttonA);
  clickCopyWithoutWaiting(buttonB);
  await act(async () => {
    writeB.resolve();
    await writeB.promise;
  });

  expect(buttonB.querySelector(".lucide-check")).toBeTruthy();
  expect(success).toHaveBeenCalledTimes(1);
  expect(getCopyTimerCount()).toBe(1);
  act(() => {
    vi.advanceTimersByTime(1000);
  });

  await act(async () => {
    writeA.resolve();
    await writeA.promise;
  });

  expect(buttonB.querySelector(".lucide-check")).toBeTruthy();
  expect(buttonA.querySelector(".lucide-check")).toBeNull();
  expect(success).toHaveBeenCalledTimes(1);
  expect(getCopyTimerCount()).toBe(1);
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(buttonB.querySelector(".lucide-check")).toBeNull();
});

it("ignores a clipboard write that resolves after the drawer unmounts", async () => {
  vi.useFakeTimers();
  const getCopyTimerCount = trackCopyResetTimers();
  const write = deferred<void>();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockReturnValue(write.promise) },
  });
  const success = vi.spyOn(toast, "success");
  const view = render(
    <QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />,
  );

  clickCopyWithoutWaiting(getCopyButtons()[0]);
  view.unmount();
  await act(async () => {
    write.resolve();
    await write.promise;
  });

  expect(success).not.toHaveBeenCalled();
  expect(getCopyTimerCount()).toBe(0);
});

it("keeps the latest successful copy indicator for its full timeout and cleans up", async () => {
  vi.useFakeTimers();
  const getCopyTimerCount = trackCopyResetTimers();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  const view = render(
    <QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />,
  );
  const [buttonA, buttonB] = getCopyButtons();

  await clickCopy(buttonA);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  await clickCopy(buttonB);
  act(() => {
    vi.advanceTimersByTime(600);
  });

  expect(buttonB.querySelector(".lucide-check")).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(900);
  });
  expect(buttonB.querySelector(".lucide-check")).toBeNull();

  await clickCopy(buttonA);
  expect(getCopyTimerCount()).toBe(1);
  view.unmount();
  expect(getCopyTimerCount()).toBe(0);
});

it("does not show copy success or start a reset timer when clipboard writing fails", async () => {
  vi.useFakeTimers();
  const getCopyTimerCount = trackCopyResetTimers();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error("clipboard unavailable")) },
  });
  render(
    <QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />,
  );

  await clickCopy(getCopyButtons()[0]);

  expect(document.querySelector(".lucide-check")).toBeNull();
  expect(getCopyTimerCount()).toBe(0);
});
