// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps the latest snippet copy indicator for its full timeout and cleans up", () => {
  vi.useFakeTimers();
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

  fireEvent.click(copyButtons[0]);
  vi.advanceTimersByTime(1000);
  fireEvent.click(copyButtons[1]);
  vi.advanceTimersByTime(600);
  expect(copyButtons[1].querySelector(".lucide-check")).toBeTruthy();

  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
