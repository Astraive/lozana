import { describe, expect, it } from "vitest";
import {
  getArrowKeyIndex,
  getPublicErrorMessage,
  isCommandPaletteShortcut,
  shouldResetErrorBoundary,
} from "@/lib/ui-utils";

describe("arrow-key navigation", () => {
  it("moves and wraps through items", () => {
    expect(getArrowKeyIndex("ArrowDown", 0, 3)).toBe(1);
    expect(getArrowKeyIndex("ArrowDown", 2, 3)).toBe(0);
    expect(getArrowKeyIndex("ArrowUp", 0, 3)).toBe(2);
    expect(getArrowKeyIndex("ArrowRight", 1, 3)).toBe(2);
    expect(getArrowKeyIndex("ArrowLeft", 1, 3)).toBe(0);
  });

  it("starts at the first or last item when none is focused", () => {
    expect(getArrowKeyIndex("ArrowDown", -1, 3)).toBe(0);
    expect(getArrowKeyIndex("ArrowUp", -1, 3)).toBe(2);
  });

  it("ignores unrelated keys and empty lists", () => {
    expect(getArrowKeyIndex("Enter", 1, 3)).toBe(1);
    expect(getArrowKeyIndex("ArrowDown", 0, 0)).toBe(0);
  });
});

describe("Cmd+K shortcut", () => {
  it("matches Cmd+K and Ctrl+K", () => {
    expect(isCommandPaletteShortcut({ key: "k", metaKey: true, ctrlKey: false })).toBe(true);
    expect(isCommandPaletteShortcut({ key: "K", metaKey: false, ctrlKey: true })).toBe(true);
  });

  it("does not match a plain key press or a different key", () => {
    expect(isCommandPaletteShortcut({ key: "k", metaKey: false, ctrlKey: false })).toBe(false);
    expect(isCommandPaletteShortcut({ key: "a", metaKey: true, ctrlKey: false })).toBe(false);
  });
});

describe("error boundary", () => {
  it("never exposes the raw error message in user-facing text", () => {
    const message = getPublicErrorMessage(new Error("GET /internal?token=secret"));
    expect(message).not.toContain("secret");
    expect(message).not.toContain("/internal");
  });

  it("resets when children or the reset key change", () => {
    const child = { type: "div" };
    expect(shouldResetErrorBoundary(child, child, "a", "a")).toBe(false);
    expect(shouldResetErrorBoundary(child, { type: "span" }, "a", "a")).toBe(true);
    expect(shouldResetErrorBoundary(child, child, "a", "b")).toBe(true);
  });

  it("resets on route change even when children are referentially stable", () => {
    // App renders <Suspense><Routes/></Suspense> as a stable element reference;
    // only the router-derived resetKey changes on navigation.
    const stableChildren = { type: "Suspense" };
    expect(
      shouldResetErrorBoundary(stableChildren, stableChildren, "/overview", "/explore")
    ).toBe(true);
    expect(
      shouldResetErrorBoundary(stableChildren, stableChildren, "/explore", "/explore")
    ).toBe(false);
  });
});
