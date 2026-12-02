// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const state = vi.hoisted(() => ({ connectionError: true }));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () => state.connectionError
    ? Promise.reject(new Error("database connection fetch failed"))
    : Promise.resolve([]),
}));
vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}));
vi.mock("@/components/live/LiveTailView", () => ({
  LiveTailView: () => <div>Mock live tail</div>,
}));
vi.mock("@/stores/app.store", () => ({
  useAppStore: () => ({ collectorUrl: "http://localhost:9308", activeCollector: "", activeEnvironment: "all" }),
}));

import CollectorPage from "@/pages/collector";

describe("Collector database connection errors", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    state.connectionError = true;
  });

  afterEach(() => cleanup());

  async function openConnections() {
    render(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));
  }

  it("shows a rejected request as an error and retries to the empty state", async () => {
    await openConnections();

    expect(await screen.findByText("Failed to load database connections")).toBeTruthy();
    expect(screen.getByText("database connection fetch failed")).toBeTruthy();
    expect(screen.queryByText("No configured connections.")).toBeNull();

    state.connectionError = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("No configured connections.")).toBeTruthy());
    expect(screen.queryByText("Failed to load database connections")).toBeNull();
  });

  it("shows the empty state for a successful empty response", async () => {
    state.connectionError = false;
    await openConnections();

    expect(await screen.findByText("No configured connections.")).toBeTruthy();
    expect(screen.queryByText("Failed to load database connections")).toBeNull();
  });
});
