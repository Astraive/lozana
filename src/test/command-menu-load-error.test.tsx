// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import App from "@/app/app";

vi.mock("@/components/layout/command-menu", () => {
  throw new TypeError("simulated command menu chunk load failure");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the app usable if the command menu chunk fails to load", async () => {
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

  render(
    <MemoryRouter initialEntries={["/not-a-route"]}>
      <App />
    </MemoryRouter>,
  );
  const main = screen.getByRole("main");

  await act(async () => {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  });

  expect(screen.getByRole("main")).toBe(main);
  expect(await screen.findByText("Search didn’t load.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reload to retry" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Dismiss search error" }));
  expect(screen.queryByText("Search didn’t load.")).toBeNull();
  expect(screen.getByRole("main")).toBe(main);

  await act(async () => {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  });
  expect(await screen.findByText("Search didn’t load.")).toBeTruthy();
  expect(screen.getByRole("main")).toBe(main);
});
