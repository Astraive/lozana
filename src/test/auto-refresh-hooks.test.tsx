// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Panel } from "@/types/dashboard";

const useQuerySpy = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQuery: (options: Record<string, unknown>) => {
      useQuerySpy(options);
      return {
        data: { rows: [], columns: [] },
        isLoading: false,
        isFetching: false,
        isSuccess: true,
        error: null,
      };
    },
  };
});

import {
  toRefetchInterval,
  useCollectorHealth,
  useErrorEvents,
  useEventsOverTime,
  useQueryEvents,
  useRecentEvents,
  useTopErrors,
  useTopServices,
} from "@/lib/hooks";
import { PanelWrapper } from "@/components/panels/PanelWrapper";
import { LogStreamPanel } from "@/components/panels/LogStreamPanel";
import { useAppStore } from "@/stores/app.store";

const initialAppState = useAppStore.getState();

function QueryEventsProbe() {
  useQueryEvents("from events | limit 10");
  return null;
}
function RecentEventsProbe() {
  useRecentEvents(50);
  return null;
}
function EventsOverTimeProbe() {
  useEventsOverTime(5, 24);
  return null;
}
function TopServicesProbe() {
  useTopServices(10);
  return null;
}
function TopErrorsProbe() {
  useTopErrors(10);
  return null;
}
function ErrorEventsProbe() {
  useErrorEvents(100);
  return null;
}
function CollectorHealthProbe() {
  useCollectorHealth();
  return null;
}

function getLastRefetchInterval(): unknown {
  const lastCall = useQuerySpy.mock.calls.at(-1);
  return lastCall?.[0]?.refetchInterval;
}

beforeEach(() => {
  useQuerySpy.mockClear();
  useAppStore.setState({ autoRefreshInterval: 0 });
});

afterEach(() => {
  cleanup();
  useAppStore.setState(initialAppState, true);
});

describe("toRefetchInterval", () => {
  it("converts seconds to milliseconds and disables polling for zero or invalid values", () => {
    expect(toRefetchInterval(0)).toBe(false);
    expect(toRefetchInterval(-5)).toBe(false);
    expect(toRefetchInterval(Number.NaN)).toBe(false);
    expect(toRefetchInterval(5)).toBe(5_000);
    expect(toRefetchInterval(15)).toBe(15_000);
    expect(toRefetchInterval(30)).toBe(30_000);
    expect(toRefetchInterval(60)).toBe(60_000);
  });
});

describe("polling hooks honor global autoRefreshInterval", () => {
  const dataHooks: Array<{ name: string; Probe: React.ComponentType }> = [
    { name: "useQueryEvents", Probe: QueryEventsProbe },
    { name: "useRecentEvents", Probe: RecentEventsProbe },
    { name: "useEventsOverTime", Probe: EventsOverTimeProbe },
    { name: "useTopServices", Probe: TopServicesProbe },
    { name: "useTopErrors", Probe: TopErrorsProbe },
    { name: "useErrorEvents", Probe: ErrorEventsProbe },
  ];

  it("sets refetchInterval to false when autoRefreshInterval is 0 (Off)", () => {
    useAppStore.setState({ autoRefreshInterval: 0 });
    for (const { name, Probe } of dataHooks) {
      useQuerySpy.mockClear();
      const { unmount } = render(<Probe />);
      expect(getLastRefetchInterval(), name).toBe(false);
      unmount();
    }
  });

  it.each([
    [5, 5_000],
    [15, 15_000],
    [30, 30_000],
    [60, 60_000],
  ])("polls at %ims when autoRefreshInterval is %is", (seconds, expectedMs) => {
    useAppStore.setState({ autoRefreshInterval: seconds });
    for (const { name, Probe } of dataHooks) {
      useQuerySpy.mockClear();
      const { unmount } = render(<Probe />);
      expect(getLastRefetchInterval(), `${name} at ${seconds}s`).toBe(expectedMs);
      unmount();
    }
  });

  it("keeps useCollectorHealth polling every 10s regardless of autoRefreshInterval", () => {
    for (const seconds of [0, 5, 15, 30, 60]) {
      useAppStore.setState({ autoRefreshInterval: seconds });
      useQuerySpy.mockClear();
      const { unmount } = render(<CollectorHealthProbe />);
      expect(getLastRefetchInterval(), `useCollectorHealth at ${seconds}s`).toBe(10_000);
      unmount();
    }
  });
});

describe("dashboard panel auto-refresh", () => {
  const basePanel: Panel = {
    id: "panel-1",
    title: "Error Rate",
    type: "stat",
    query: "from events | summarize count()",
    position: { x: 0, y: 0, w: 3, h: 2 },
  };

  it("applies global autoRefreshInterval to PanelWrapper by default", () => {
    useAppStore.setState({ autoRefreshInterval: 0 });
    const view = render(<PanelWrapper panel={basePanel}>{() => <div>ok</div>}</PanelWrapper>);
    expect(getLastRefetchInterval()).toBe(false);

    useAppStore.setState({ autoRefreshInterval: 15 });
    view.rerender(<PanelWrapper panel={basePanel}>{() => <div>ok</div>}</PanelWrapper>);
    expect(getLastRefetchInterval()).toBe(15_000);
  });

  it("preserves LogStreamPanel local pause toggle regardless of global autoRefreshInterval", () => {
    useAppStore.setState({ autoRefreshInterval: 30 });
    const logPanel: Panel = { ...basePanel, id: "log-1", title: "Live Logs", type: "logstream" };
    render(<LogStreamPanel panel={logPanel} />);

    // Live stream keeps its 5s cadence
    expect(getLastRefetchInterval()).toBe(5_000);

    // Pausing disables refetching even though global autoRefreshInterval is 30s
    fireEvent.click(screen.getByRole("button", { name: /pause/i }));
    expect(getLastRefetchInterval()).toBe(false);
  });
});
