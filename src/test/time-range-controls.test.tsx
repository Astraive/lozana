// @vitest-environment jsdom

import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { AutoRefreshControl } from "@/components/common/AutoRefreshControl";
import { useAppStore } from "@/stores/app.store";
import { DEFAULT_TIME_RANGE } from "@/lib/time-range";
import {
  useCollectorHealth,
  useErrorEvents,
  useEventsOverTime,
  useQueryEvents,
  useRecentEvents,
  useTopErrors,
  useTopServices,
} from "@/lib/hooks";

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    queryLqlEvents: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    getRecentEvents: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    getEventsOverTime: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    getTopServices: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    getTopErrors: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    getErrorEvents: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
  };
});

vi.mock("@/lib/api/collector", () => ({
  getCollectorHealth: vi.fn().mockResolvedValue({ status: "ok" }),
  getCollectorVersion: vi.fn().mockResolvedValue({ version: "0.4.1", build: "test" }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="Mock Monaco Editor"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

import ExplorePage from "@/pages/explore";
import { queryLqlEvents } from "@/lib/api/events";

afterEach(() => {
  cleanup();
  useAppStore.setState({
    timeRange: DEFAULT_TIME_RANGE,
    autoRefreshInterval: 0,
  });
  vi.clearAllMocks();
});

describe("TimeRangePicker", () => {
  it("supports keyboard navigation and relative preset selection", () => {
    const onChange = vi.fn();
    render(<TimeRangePicker value={{ type: "relative", preset: "1h" }} onChange={onChange} />);

    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toContain("Last 1h");

    // ArrowDown opens popover at current selection (1h), next ArrowDown moves to 6h, Enter selects it
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox", { name: "Time range" })).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith({ type: "relative", preset: "6h" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("validates and applies custom absolute UTC ranges", () => {
    const onChange = vi.fn();
    render(<TimeRangePicker value={{ type: "relative", preset: "15m" }} onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox"));
    const fromInput = screen.getByLabelText("From");
    const toInput = screen.getByLabelText("To");

    // Inverted range shows validation error and does not call onChange
    fireEvent.change(fromInput, { target: { value: "2026-12-11 15:30:00 UTC" } });
    fireEvent.change(toInput, { target: { value: "2026-12-11 14:00:00 UTC" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply time range" }));

    expect(screen.getByRole("alert").textContent).toContain("Start time must be before end time");
    expect(onChange).not.toHaveBeenCalled();

    // Valid range calls onChange with normalized ISO-8601 UTC bounds and closes popover
    fireEvent.change(fromInput, { target: { value: "2026-12-11 14:00:00 UTC" } });
    fireEvent.change(toInput, { target: { value: "2026-12-11 15:30:00 UTC" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply time range" }));

    expect(onChange).toHaveBeenCalledWith({
      type: "absolute",
      from: "2026-12-11T14:00:00.000Z",
      to: "2026-12-11T15:30:00.000Z",
    });
    expect(screen.queryByTestId("time-range-popover")).toBeNull();
  });
});

describe("AutoRefreshControl", () => {
  it("triggers manual refresh and updates global autoRefreshInterval", () => {
    const onRefresh = vi.fn();
    render(<AutoRefreshControl onRefresh={onRefresh} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(onRefresh).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "15s" }));
    expect(useAppStore.getState().autoRefreshInterval).toBe(15);
  });

  it("shows a paused indicator when an absolute time range is active", () => {
    useAppStore.setState({
      autoRefreshInterval: 15,
      timeRange: {
        type: "absolute",
        from: "2026-12-11T14:00:00.000Z",
        to: "2026-12-11T15:30:00.000Z",
      },
    });

    render(<AutoRefreshControl onRefresh={() => {}} />);
    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toContain("Paused");

    fireEvent.click(trigger);
    expect(screen.getByText("Paused on absolute range")).toBeTruthy();
  });
});

describe("event hooks global auto-refresh wiring", () => {
  function HooksHarness() {
    useQueryEvents("from events | limit 5");
    useQueryEvents("from events | limit 5", {}, 100, true, undefined, false);
    useRecentEvents(10);
    useEventsOverTime(5, 24);
    useTopServices(5);
    useTopErrors(5);
    useErrorEvents(10);
    useCollectorHealth();
    return null;
  }

  it("applies global autoRefreshInterval across all event hooks, pauses on absolute ranges, and keeps collector health at 10s", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    useAppStore.setState({
      autoRefreshInterval: 15,
      timeRange: { type: "relative", preset: "15m" },
    });

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <HooksHarness />
      </QueryClientProvider>,
    );

    const queries = client.getQueryCache().getAll();
    const healthQuery = queries.find((q) => q.queryKey.includes("health"));
    const recentQuery = queries.find((q) => q.queryKey.includes("recent"));
    const overTimeQuery = queries.find((q) => q.queryKey.includes("over-time"));
    const topServicesQuery = queries.find((q) => q.queryKey.includes("top-services"));
    const topErrorsQuery = queries.find((q) => q.queryKey.includes("top-errors"));
    const errorsQuery = queries.find((q) => q.queryKey.includes("errors"));

    expect((healthQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(10_000);
    expect((recentQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(15_000);
    expect((overTimeQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(15_000);
    expect((topServicesQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(15_000);
    expect((topErrorsQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(15_000);
    expect((errorsQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(15_000);

    // Switch to absolute range -> event polling pauses, collector health stays 10s
    useAppStore.setState({
      timeRange: {
        type: "absolute",
        from: "2026-12-11T14:00:00.000Z",
        to: "2026-12-11T15:30:00.000Z",
      },
    });
    rerender(
      <QueryClientProvider client={client}>
        <HooksHarness />
      </QueryClientProvider>,
    );

    expect((healthQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(10_000);
    expect((recentQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(false);
    expect((overTimeQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(false);
    expect((topServicesQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(false);
    expect((topErrorsQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(false);
    expect((errorsQuery?.observers[0]?.options as { refetchInterval?: unknown })?.refetchInterval).toBe(false);
  });
});

describe("ExplorePage time range integration", () => {
  function LocationDisplay() {
    const loc = useLocation();
    return <div data-testid="location-search">{loc.search}</div>;
  }

  it("restores absolute time range from URL and scopes executed LQL without mutating editor text", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const url =
      "/explore?q=from%20events%20%7C%20limit%2025&from=2026-12-11T14:00:00.000Z&to=2026-12-11T15:30:00.000Z";

    render(
      <React.StrictMode>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[url]}>
            <ExplorePage />
            <LocationDisplay />
          </MemoryRouter>
        </QueryClientProvider>
      </React.StrictMode>,
    );

    // Editor keeps raw unmutated LQL
    const editor = screen.getByLabelText("Mock Monaco Editor") as HTMLTextAreaElement;
    expect(editor.value).toBe("from events | limit 25");

    // Store synced to absolute URL range
    expect(useAppStore.getState().timeRange).toEqual({
      type: "absolute",
      from: "2026-12-11T14:00:00.000Z",
      to: "2026-12-11T15:30:00.000Z",
    });

    // Executed LQL was scoped with parameterized timestamp bounds
    const calls = vi.mocked(queryLqlEvents).mock.calls;
    const scopedCall = calls.find(
      ([q]) => q === "from events | where timestamp >= $time_from and timestamp <= $time_to | limit 25",
    );
    expect(scopedCall).toBeTruthy();
    expect(scopedCall?.[1]).toEqual({
      time_from: { type: "timestamp", value: "2026-12-11T14:00:00.000Z" },
      time_to: { type: "timestamp", value: "2026-12-11T15:30:00.000Z" },
    });

    // Selecting a relative preset updates URL without losing `q`
    fireEvent.click(screen.getAllByRole("combobox")[0]!);
    fireEvent.click(screen.getByRole("option", { name: "Last 15m" }));
    expect(screen.getByTestId("location-search").textContent).toContain("range=15m");
    expect(screen.getByTestId("location-search").textContent).toContain("q=");
  });
});
