// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const state = vi.hoisted(() => ({ health: {} as Record<string, unknown> }));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () => Promise.resolve([]),
}));
vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    data: state.health,
    isLoading: false,
    isError: false,
    error: null,
  }),
}));
vi.mock("@/components/live/LiveTailView", () => ({
  LiveTailView: () => <div>Mock live tail</div>,
}));
vi.mock("@/stores/app.store", () => ({
  useAppStore: () => ({
    collectorUrl: "http://localhost:9308",
    activeCollector: "",
    activeEnvironment: "all",
  }),
}));

import CollectorPage from "@/pages/collector";

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(cleanup);

async function renderMetricValues(health: Record<string, unknown>) {
  state.health = health;
  const view = render(<CollectorPage />);
  fireEvent.click(screen.getByText("Pipeline & Sinks"));
  await screen.findByText("No configured connections.");

  return Array.from(view.container.querySelectorAll<HTMLElement>(".text-2xl"))
    .map((element) => element.textContent);
}

describe("Collector health metric cards", () => {
  it("renders each positive and zero counter once", async () => {
    const values = await renderMetricValues({
      status: "ok",
      events_ingested: 12,
      events_accepted: 0,
      events_quarantined: 3,
      dlq_size: 4,
      sinks: [],
    });

    expect(values).toEqual(["12", "0", "3", "4"]);
  });

  it("renders em-dash for missing metrics instead of coercing to zero", async () => {
    const values = await renderMetricValues({
      status: "ok",
      events_ingested: null,
      events_accepted: undefined,
      events_quarantined: null,
      dlq_size: undefined,
      sinks: [],
    });

    expect(values).toEqual(["—", "—", "—", "—"]);
  });

  it("renders dash placeholders when sink counters are omitted by /sinks", async () => {
    state.health = {
      status: "ok",
      events_ingested: 25,
      events_accepted: 25,
      events_quarantined: 0,
      dlq_size: 0,
      sinks: [{ name: "duckdb", status: "healthy", circuit_state: "not_configured" }],
    };

    render(<CollectorPage />);
    fireEvent.click(screen.getByText("Pipeline & Sinks"));
    await screen.findByText("No configured connections.");

    const row = screen.getByText("duckdb").closest("tr");
    const cells = Array.from(row?.querySelectorAll("td") ?? []).map((cell) => cell.textContent);
    expect(cells).toEqual(["duckdb", "healthy", "—", "—"]);
  });
});
