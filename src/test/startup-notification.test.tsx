// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "@/app/app";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  }));
  vi.stubGlobal("cancelIdleCallback", () => undefined);
});

afterEach(() => {
  cleanup();
  for (const item of toast.getToasts()) toast.dismiss(item.id);
  vi.unstubAllGlobals();
});

function renderApp() {
  render(
    <MemoryRouter initialEntries={["/not-a-route"]}>
      <App />
    </MemoryRouter>,
  );
}

function holdBrowserIdle() {
  const idle: { release?: () => void } = {};
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
    idle.release = () => callback({ didTimeout: true, timeRemaining: () => 0 });
    return 1;
  });
  return idle;
}

it("displays startup notifications before the browser becomes idle", async () => {
  holdBrowserIdle();
  renderApp();

  const message = "Startup notification before idle";
  act(() => {
    toast.error(message);
  });

  expect(await screen.findByText(message)).toBeTruthy();
});

it("preserves the non-dismissible state of an active notification from before mount", async () => {
  const idle = holdBrowserIdle();
  const message = "Startup operation still in progress";
  const id = toast.error(message, {
    description: "Wait for the operation to finish",
    dismissible: false,
  });
  renderApp();
  await act(async () => { idle.release?.(); });

  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.getByText("Wait for the operation to finish")).toBeTruthy();
  const active = toast.getToasts().find((item) => item.id === id);
  expect(active && "dismissible" in active ? active.dismissible : undefined).toBe(false);
});

it("keeps notifications dismissed before mount out of the live region", async () => {
  const idle = holdBrowserIdle();
  const dismissed = toast.info("Dismissed before app mount");
  toast.dismiss(dismissed);
  toast.warning("Still active before app mount");
  renderApp();
  await act(async () => { idle.release?.(); });

  expect(await screen.findByText("Still active before app mount")).toBeTruthy();
  expect(screen.queryByText("Dismissed before app mount")).toBeNull();
});
