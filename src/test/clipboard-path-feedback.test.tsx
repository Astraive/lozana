// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { QuerySnippetsDrawer } from "@/components/lql/QuerySnippetsDrawer";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function rejectClipboard() {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.reject(new Error("permission denied"))) },
  });
}

it("does not report success when a snippet copy fails", async () => {
  rejectClipboard();
  render(<QuerySnippetsDrawer open onOpenChange={() => {}} onSelectSnippet={() => {}} />);
  const copyButton = Array.from(document.querySelectorAll("button")).find((button) =>
    button.querySelector(".lucide-copy"),
  );
  expect(copyButton).toBeTruthy();
  fireEvent.click(copyButton!);

  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(toast.success).not.toHaveBeenCalled();
});

it("does not report success when copying an event row fails", async () => {
  rejectClipboard();
  render(<EventDataGrid events={[{ service: "api" }]} onSelectEvent={() => {}} />);
  fireEvent.click(screen.getByTitle("Copy JSON"));

  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(toast.success).not.toHaveBeenCalled();
});
