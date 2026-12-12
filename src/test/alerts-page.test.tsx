// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AlertsPage, { PRESET_ALERTS, extractAlertCount } from "@/pages/alerts";

const { useQueryEventsMock } = vi.hoisted(() => ({
  useQueryEventsMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: useQueryEventsMock,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("extractAlertCount", () => {
  it("extracts numeric counts and defaults empty rows to 0", () => {
    expect(extractAlertCount(undefined)).toBe(0);
    expect(extractAlertCount([])).toBe(0);
    expect(extractAlertCount([{ count: 42 }])).toBe(42);
    expect(extractAlertCount([{ "count()": "142" }])).toBe(142);
  });
});

describe("AlertsPage live LQL threshold checks", () => {
  it("runs live LQL queries for every preset rule, displays live statuses, links to Explore, and has no coming-soon or disabled placeholder buttons", () => {
    const refetchMocks = PRESET_ALERTS.map(() => vi.fn().mockResolvedValue({}));
    const updatedAt = Date.parse("2026-12-11T12:34:56Z");

    useQueryEventsMock.mockImplementation((query: string) => {
      const idx = PRESET_ALERTS.findIndex((r) => r.query === query);
      if (idx === 0) {
        return {
          data: { columns: ["count"], rows: [{ count: 142 }] },
          isLoading: false,
          isFetching: false,
          isError: false,
          error: null,
          dataUpdatedAt: updatedAt,
          refetch: refetchMocks[0],
        };
      }
      if (idx === 1) {
        return {
          data: { columns: ["count"], rows: [{ count: 3 }] },
          isLoading: false,
          isFetching: false,
          isError: false,
          error: null,
          dataUpdatedAt: updatedAt,
          refetch: refetchMocks[1],
        };
      }
      if (idx === 2) {
        return {
          data: undefined,
          isLoading: true,
          isFetching: true,
          isError: false,
          error: null,
          dataUpdatedAt: 0,
          refetch: refetchMocks[2],
        };
      }
      return {
        data: undefined,
        isLoading: false,
        isFetching: false,
        isError: true,
        error: new Error("collector query timed out"),
        dataUpdatedAt: 0,
        refetch: refetchMocks[3],
      };
    });

    render(
      <MemoryRouter>
        <AlertsPage />
      </MemoryRouter>,
    );

    // Every preset rule executes via useQueryEvents
    expect(useQueryEventsMock).toHaveBeenCalledTimes(PRESET_ALERTS.length);
    for (const rule of PRESET_ALERTS) {
      expect(useQueryEventsMock).toHaveBeenCalledWith(rule.query, {}, 1);
    }

    // No coming soon copy or disabled placeholder buttons
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.queryByText(/coming in a future release/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /connect cortex/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /configure/i })).toBeNull();

    // On-demand notice bar and live status badges
    expect(screen.getByRole("status").textContent).toContain("On-demand evaluation via live LQL queries");
    expect(screen.getByText("Breached · 142/min")).toBeTruthy();
    expect(screen.getByText("OK · 3/10min")).toBeTruthy();
    expect(screen.getByText("Checking…")).toBeTruthy();
    expect(screen.getByText("Query failed")).toBeTruthy();
    expect(screen.getByText("collector query timed out")).toBeTruthy();

    // Active Explore links for all 4 rules
    const exploreLinks = screen.getAllByRole("link", { name: /Open in Explore/i });
    expect(exploreLinks).toHaveLength(PRESET_ALERTS.length);
    PRESET_ALERTS.forEach((rule, index) => {
      expect(exploreLinks[index].getAttribute("href")).toBe(
        `/explore?q=${encodeURIComponent(rule.query)}`,
      );
    });

    // Refresh Checks button triggers refetch on all preset rules
    fireEvent.click(screen.getByRole("button", { name: /Refresh Checks/i }));
    for (const refetch of refetchMocks) {
      expect(refetch).toHaveBeenCalledTimes(1);
    }
  });
});
