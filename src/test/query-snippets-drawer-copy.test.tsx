// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderDrawer() {
  render(<QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />);
  const copyButton = Array.from(document.querySelectorAll("button")).find((button) =>
    button.querySelector(".lucide-copy"),
  );
  expect(copyButton).toBeTruthy();
  fireEvent.click(copyButton!);
}

it("reports copy success only after the clipboard write resolves", async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.reject(new Error("permission denied"))) },
  });

  renderDrawer();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to copy snippet"));
  expect(toast.success).not.toHaveBeenCalled();
});

it("handles an unavailable clipboard without reporting success", async () => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });

  renderDrawer();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to copy snippet"));
  expect(toast.success).not.toHaveBeenCalled();
});
