// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useAppStore } from "@/stores/app.store";

const hookCalls = vi.hoisted(() => ({
  topServices: [] as unknown[][],
  topErrors: [] as unknown[][],
  eventsOverTime: [] as unknown[][],
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorHealth: () => ({
    data: {
      status: "ok",
      version: "0.3.1",
      events_ingested: 48290,
      events_accepted: 48112,
      events_rejected: 178,
      dlq_size: 0,
      sinks: [],
    },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useTopServices: (...args: unknown[]) => {
    hookCalls.topServices.push(args);
    return { data: { rows: [] }, error: null, isLoading: false, isError: false };
  },
  useTopErrors: (...args: unknown[]) => {
    hookCalls.topErrors.push(args);
    return { data: { rows: [] }, error: null, isLoading: false, isError: false };
  },
  useErrorSummary: () => ({
    data: { rows: [{ event_count: 12 }] },
    error: null,
    isLoading: false,
    isError: false,
  }),
  useEventsOverTime: (...args: unknown[]) => {
    hookCalls.eventsOverTime.push(args);
    return {
      data: { rows: [{ bin: "13:00", event_count: 100 }] },
      error: null,
      isLoading: false,
      isError: false,
    };
  },
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  BarChart: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  LineChart: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Bar: () => null,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

import OverviewPage from "@/pages/overview";

beforeEach(() => {
  hookCalls.topServices.length = 0;
  hookCalls.topErrors.length = 0;
  hookCalls.eventsOverTime.length = 0;
});

afterEach(() => {
  cleanup();
});

describe("OverviewPage dynamic time range display", () => {
  it("renders dynamic Event Volume title and bin interval from store timeRange", () => {
    const range = { type: "relative" as const, preset: "15m" as const };
    useAppStore.setState({ timeRange: range });
    render(<OverviewPage />);

    expect(screen.getByText("Event Volume (Last 15m)")).toBeTruthy();
    expect(screen.getByText("1m intervals")).toBeTruthy();
    expect(hookCalls.eventsOverTime[0]).toEqual([range]);
    expect(hookCalls.topServices[0]).toEqual([8, range]);
    expect(hookCalls.topErrors[0]).toEqual([8, range]);
  });

  it("updates heading and bin interval for 24h window", () => {
    useAppStore.setState({ timeRange: { type: "relative", preset: "24h" } });
    render(<OverviewPage />);

    expect(screen.getByText("Event Volume (Last 24h)")).toBeTruthy();
    expect(screen.getByText("1h intervals")).toBeTruthy();
  });
});
