// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Panel } from "@/types/dashboard";
import type { ServiceGraph, IncidentGraph } from "@/types/cortex";

const globalsCss = readFileSync(resolve(process.cwd(), "src/styles/globals.css"), "utf8");

const queryState = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: () => ({
    data: { rows: queryState.rows, duration_ms: 12 },
    isLoading: false,
    isFetching: false,
    error: null,
  }),
}));

vi.mock("@/stores/dashboard.store", () => ({
  useDashboardStore: (selector: (s: unknown) => unknown) =>
    selector({
      interpolateQuery: (q: string) => q,
      isEditingLayout: false,
    }),
}));

import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { BarChart } from "@/components/charts/BarChart";
import { PieChart } from "@/components/charts/PieChart";
import { TimeSeriesPanel } from "@/components/panels/TimeSeriesPanel";
import { BarPanel } from "@/components/panels/BarPanel";
import { PiePanel } from "@/components/panels/PiePanel";
import { HeatmapPanel } from "@/components/panels/HeatmapPanel";
import { GaugePanel } from "@/components/panels/GaugePanel";
import { StatPanel } from "@/components/panels/StatPanel";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
import { IncidentGraphViewer } from "@/components/cortex/IncidentGraphViewer";

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseThemeTokens(css: string, selector: ":root" | ".light"): Record<string, string> {
  const escaped = selector.replace(".", "\\.");
  const blockMatch = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  if (!blockMatch) throw new Error(`Missing CSS block for ${selector}`);
  const tokens: Record<string, string> = {};
  for (const match of blockMatch[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

beforeEach(() => {
  queryState.rows = [];
  cleanup();
});

describe("WCAG 1.4.11 non-text contrast tokens in globals.css", () => {
  const checkedTokens = [
    "--chart-grid",
    "--chart-track",
    "--graph-edge",
    "--graph-node-border",
    "--graph-focus-ring",
    "--heatmap-border",
    "--heatmap-1",
    "--heatmap-2",
    "--heatmap-3",
    "--heatmap-4",
  ] as const;

  for (const theme of [":root", ".light"] as const) {
    it(`meets >= 3:1 contrast against --card and --background in ${theme}`, () => {
      const tokens = parseThemeTokens(globalsCss, theme);
      const card = tokens["--card"];
      const background = tokens["--background"];
      expect(card).toMatch(/^#[0-9a-f]{6}$/i);
      expect(background).toMatch(/^#[0-9a-f]{6}$/i);

      for (const token of checkedTokens) {
        const value = tokens[token];
        expect(value, `${theme} missing ${token}`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(
          contrastRatio(value, card),
          `${theme} ${token} (${value}) vs --card (${card})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(value, background),
          `${theme} ${token} (${value}) vs --background (${background})`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    });
  }
});

describe("PanelWrapper Chart/Table toggle and button aria-labels", () => {
  it("toggles TimeSeriesPanel, BarPanel, PiePanel, and HeatmapPanel into semantic tables", () => {
    const panels: {
      renderPanel: () => ReturnType<typeof render>;
      rows: Record<string, unknown>[];
      expectedCell: string;
    }[] = [
      {
        rows: [
          { bin: "14:00", event_count: 120, service: "api" },
          { bin: "14:20", event_count: 240, service: "api" },
        ],
        expectedCell: "240",
        renderPanel: () =>
          render(
            <TimeSeriesPanel
              panel={{
                id: "ts-1",
                title: "Event Throughput",
                type: "timeseries",
                query: "from events",
                position: { x: 0, y: 0, w: 6, h: 4 },
              }}
              onEdit={() => {}}
            />,
          ),
      },
      {
        rows: [
          { service: "gateway", count: 42 },
          { service: "auth", count: 18 },
        ],
        expectedCell: "gateway",
        renderPanel: () =>
          render(
            <BarPanel
              panel={{
                id: "bar-1",
                title: "Top Services",
                type: "bar",
                query: "from events",
                position: { x: 0, y: 0, w: 6, h: 4 },
              }}
              onEdit={() => {}}
            />,
          ),
      },
      {
        rows: [
          { status_code: "5xx Timeout", count: 42 },
          { status_code: "4xx Auth", count: 28 },
        ],
        expectedCell: "60%",
        renderPanel: () =>
          render(
            <PiePanel
              panel={{
                id: "pie-1",
                title: "Error Distribution",
                type: "pie",
                query: "from events",
                position: { x: 0, y: 0, w: 6, h: 4 },
              }}
              onEdit={() => {}}
            />,
          ),
      },
      {
        rows: [
          { time_bucket: "14:20", latency_bucket: "100ms", count: 19 },
          { time_bucket: "14:25", latency_bucket: "150ms", count: 34 },
        ],
        expectedCell: "34",
        renderPanel: () =>
          render(
            <HeatmapPanel
              panel={{
                id: "hm-1",
                title: "Latency Heatmap",
                type: "heatmap",
                query: "from events",
                position: { x: 0, y: 0, w: 6, h: 4 },
              }}
              onEdit={() => {}}
            />,
          ),
      },
    ];

    for (const tc of panels) {
      cleanup();
      queryState.rows = tc.rows;
      tc.renderPanel();

      // Fullscreen and actions buttons expose accessible names
      expect(screen.getByRole("button", { name: /^Fullscreen / })).toBeTruthy();
      expect(screen.getByRole("button", { name: /actions$/ })).toBeTruthy();

      // Toggle to Table view
      const tableBtn = screen.getByRole("button", { name: "Table" });
      expect(tableBtn.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(tableBtn);
      expect(tableBtn.getAttribute("aria-pressed")).toBe("true");

      const table = screen.getByRole("table");
      expect(within(table).getAllByRole("columnheader").length).toBeGreaterThanOrEqual(2);
      expect(table.textContent).toContain(tc.expectedCell);
    }
  });
});

describe("Standalone charts accessibility and table toggle", () => {
  it("exposes role=img, aria-label, aria-describedby, and table mode on TimeSeriesChart, BarChart, and PieChart", () => {
    const { rerender } = render(
      <TimeSeriesChart
        data={[{ timestamp: "14:00", value: 10 }, { timestamp: "14:10", value: 25 }]}
        xField="timestamp"
        yField="value"
        title="Throughput"
        enableTableToggle
      />,
    );
    const tsImg = screen.getByRole("img", { name: "Throughput" });
    expect(tsImg.getAttribute("aria-describedby")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table").textContent).toContain("14:10");

    rerender(
      <BarChart
        data={[{ name: "api", value: 15 }, { name: "web", value: 30 }]}
        xField="name"
        yField="value"
        title="Requests by Service"
        enableTableToggle
      />,
    );
    expect(screen.getByRole("img", { name: "Requests by Service" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table").textContent).toContain("web");

    rerender(
      <PieChart
        data={[
          { name: "5xx", value: 60 },
          { name: "4xx", value: 40 },
        ]}
        title="Errors"
        enableTableToggle
      />,
    );
    expect(screen.getByRole("img", { name: "Errors" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table").textContent).toContain("60%");
  });
});

describe("HeatmapPanel keyboard grid navigation", () => {
  it("supports arrow-key roving focus and updates the accessible readout bar", () => {
    queryState.rows = [
      { time_bucket: "14:00", latency_bucket: "50ms", count: 5 },
      { time_bucket: "14:05", latency_bucket: "50ms", count: 12 },
      { time_bucket: "14:00", latency_bucket: "100ms", count: 20 },
      { time_bucket: "14:05", latency_bucket: "100ms", count: 34 },
    ];
    render(
      <HeatmapPanel
        panel={{
          id: "hm-nav",
          title: "Latency Heatmap",
          type: "heatmap",
          query: "from events",
          position: { x: 0, y: 0, w: 6, h: 4 },
        }}
      />,
    );

    const grid = screen.getByRole("grid", { name: "Latency Heatmap heatmap grid" });
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells).toHaveLength(4);
    expect(cells[0].getAttribute("tabindex")).toBe("0");
    expect(cells[1].getAttribute("tabindex")).toBe("-1");

    // Focus first cell, move right then down
    const getReadout = () =>
      screen.getAllByRole("status").find((el) => el.textContent?.includes("Focused:"))!;

    cells[0].focus();
    fireEvent.focus(cells[0]);
    expect(getReadout().textContent).toContain("14:00, 50ms");

    fireEvent.keyDown(cells[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(cells[1]);
    expect(cells[1].getAttribute("tabindex")).toBe("0");
    expect(getReadout().textContent).toContain("14:05, 50ms");

    fireEvent.keyDown(cells[1], { key: "ArrowDown" });
    expect(document.activeElement).toBe(cells[3]);
    expect(getReadout().textContent).toContain("14:05, 100ms");
    expect(getReadout().textContent).toContain("34");
  });
});

describe("GaugePanel and StatPanel semantics and non-color threshold badges", () => {
  it("exposes role=meter with ARIA bounds and a visible Warning badge in GaugePanel", () => {
    queryState.rows = [{ error_rate: 4.8 }];
    const gaugePanel: Panel = {
      id: "g-1",
      title: "Error Rate",
      type: "gauge",
      query: "from events",
      position: { x: 0, y: 0, w: 6, h: 4 },
      visualization: {
        gaugeMin: 0,
        gaugeMax: 10,
        unit: "percent",
        thresholds: [
          { value: 3, color: "#f59e0b", label: "Warning" },
          { value: 7, color: "#ef4444", label: "Critical" },
        ],
      },
    };

    const { container } = render(<GaugePanel panel={gaugePanel} />);
    const meter = screen.getByRole("meter", { name: "Error Rate" });
    expect(meter.getAttribute("aria-valuenow")).toBe("4.8");
    expect(meter.getAttribute("aria-valuemin")).toBe("0");
    expect(meter.getAttribute("aria-valuemax")).toBe("10");
    expect(meter.textContent).toContain("Warning");
    expect(container.innerHTML).toContain("var(--chart-track)");
  });

  it("renders a threshold status badge and accessible sparkline in StatPanel", () => {
    queryState.rows = [
      { count: 95 },
      { count: 80 },
      { count: 110 },
    ];
    const statPanel: Panel = {
      id: "s-1",
      title: "CPU Usage",
      type: "stat",
      query: "from events",
      position: { x: 0, y: 0, w: 4, h: 3 },
      visualization: {
        unit: "percent",
        sparkline: true,
        thresholds: [
          { value: 70, color: "#f59e0b", label: "Warning" },
          { value: 90, color: "#ef4444", label: "Critical" },
        ],
      },
    };

    render(<StatPanel panel={statPanel} />);
    expect(screen.getByText("Critical")).toBeTruthy();
    const sparkline = screen.getByRole("img", { name: /Sparkline trend across 3 points/i });
    expect(sparkline).toBeTruthy();
  });
});

describe("ServiceTopologyGraph and IncidentGraphViewer keyboard and list modes", () => {
  const serviceGraph: ServiceGraph = {
    nodes: [
      {
        id: "api",
        name: "api-gateway",
        health: "healthy",
        request_rate: 120,
        p95_latency_ms: 42,
        error_rate: 0.2,
        event_count: 5000,
      },
      {
        id: "billing",
        name: "billing-svc",
        health: "failing",
        request_rate: 30,
        p95_latency_ms: 480,
        error_rate: 14.5,
        event_count: 900,
      },
    ],
    edges: [
      {
        source: "api",
        target: "billing",
        call_rate: 30,
        error_rate: 14.5,
        p95_latency_ms: 480,
      },
    ],
  };

  it("navigates ServiceTopologyGraph nodes by keyboard, shows focus ring, and toggles List view", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <MemoryRouter>
        <ServiceTopologyGraph graph={serviceGraph} onSelectService={onSelect} />
      </MemoryRouter>,
    );

    const svg = container.querySelector('svg[role="group"]')!;
    expect(svg.querySelector("title")?.textContent).toContain("Service Dependency Topology");
    expect(svg.querySelector("desc")?.textContent).toContain("2 services");
    expect(container.innerHTML).toContain("var(--graph-edge)");

    const nodeButtons = within(svg as unknown as HTMLElement).getAllByRole("button");
    expect(nodeButtons).toHaveLength(2);
    expect(nodeButtons[0].getAttribute("tabindex")).toBe("0");
    expect(nodeButtons[1].getAttribute("tabindex")).toBe("-1");

    // Focus first node, move with ArrowRight, activate with Enter
    fireEvent.focus(nodeButtons[0]);
    expect(svg.querySelector('[data-focus-ring="true"]')).toBeTruthy();

    fireEvent.keyDown(nodeButtons[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(nodeButtons[1]);

    fireEvent.keyDown(nodeButtons[1], { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "billing" }));

    // Toggle to semantic List view
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Service topology list" });
    expect(list.textContent).toContain("api-gateway");
    expect(list.textContent).toContain("billing-svc");
    expect(list.textContent).toContain("failing");
  });

  const incidentGraph: IncidentGraph = {
    incident_id: "inc-1",
    nodes: [
      {
        id: "n1",
        type: "metric_anomaly",
        service: "api-gateway",
        label: "504 timeout spike",
        timestamp: "2026-12-11T14:20:00Z",
        is_culprit: false,
      },
      {
        id: "n2",
        type: "event",
        service: "db-primary",
        label: "Lock contention",
        timestamp: "2026-12-11T14:19:30Z",
        is_culprit: true,
      },
    ],
    edges: [{ source: "n2", target: "n1", relation: "caused", confidence: 0.92 }],
  };

  it("navigates IncidentGraphViewer nodes by keyboard, shows CULPRIT badge, and toggles List view", () => {
    const onSelectNode = vi.fn();
    const { container } = render(
      <IncidentGraphViewer graph={incidentGraph} onSelectNode={onSelectNode} />,
    );

    const svg = container.querySelector('svg[role="group"]')!;
    expect(svg.querySelector("title")?.textContent).toContain("Incident Causal Chain");
    expect(svg.querySelector("desc")?.textContent).toContain("1 identified culprit");
    expect(svg.textContent).toContain("CULPRIT");
    expect(container.innerHTML).toContain("var(--graph-node-border)");

    const nodeButtons = within(svg as unknown as HTMLElement).getAllByRole("button");
    expect(nodeButtons).toHaveLength(2);

    fireEvent.focus(nodeButtons[0]);
    expect(svg.querySelector('[data-focus-ring="true"]')).toBeTruthy();

    fireEvent.keyDown(nodeButtons[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(nodeButtons[1]);

    fireEvent.keyDown(nodeButtons[1], { key: " " });
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: "n2", is_culprit: true }));

    // Switch to List view
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Causal chain steps" });
    expect(list.textContent).toContain("db-primary");
    expect(list.textContent).toContain("CULPRIT");
    expect(list.textContent).toContain("caused (92%)");
  });
});
