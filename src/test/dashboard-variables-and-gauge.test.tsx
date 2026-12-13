// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const mockUseQueryEvents = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
}));

import { VariableBar } from "@/components/dashboard/VariableBar";
import { PanelWrapper } from "@/components/panels/PanelWrapper";
import { GaugePanel } from "@/components/panels/GaugePanel";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";
import { useDashboardStore } from "@/stores/dashboard.store";
import type { Panel } from "@/types/dashboard";

const initialDashboardState = useDashboardStore.getState();

describe("Template variables, starter presets, and GaugePanel units", () => {
  beforeEach(() => {
    mockUseQueryEvents.mockReset();
    mockUseQueryEvents.mockReturnValue({
      data: { columns: ["count"], rows: [{ count: 14 }], duration_ms: 12 },
      isLoading: false,
      isFetching: false,
      error: null,
    });
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    cleanup();
    useDashboardStore.setState(initialDashboardState, true);
  });

  it("renders Environment dropdown options once each without duplicating 'all'", () => {
    const overview = STARTER_PRESETS.find((d) => d.id === "preset-system-overview")!;
    const envVar = overview.variables.find((v) => v.name === "environment")!;

    // Starter preset should not duplicate "all" in options when includeAll is true.
    expect(envVar.options).toEqual(["production", "staging", "dev"]);

    render(<VariableBar variables={[envVar]} />);
    const select = screen.getByLabelText("Environment") as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual(["all", "production", "staging", "dev"]);
  });

  it("deduplicates 'all' in VariableBar even when an imported variable includes 'all' in options", () => {
    render(
      <VariableBar
        variables={[
          {
            id: "v-env",
            name: "environment",
            label: "Environment",
            type: "custom",
            options: ["all", "production", "staging", "dev", "production"],
            includeAll: true,
          },
        ]}
      />
    );
    const select = screen.getByLabelText("Environment") as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual(["all", "production", "staging", "dev"]);
  });

  it("binds $service and $environment in starter preset panel queries", () => {
    const overview = STARTER_PRESETS.find((d) => d.id === "preset-system-overview")!;
    for (const panel of overview.panels) {
      expect(panel.query).toContain("$service");
      expect(panel.query).toContain("$environment");
    }

    const httpHealth = STARTER_PRESETS.find((d) => d.id === "preset-http-health")!;
    for (const panel of httpHealth.panels) {
      expect(panel.query).toContain("$service");
    }

    const errorIntel = STARTER_PRESETS.find((d) => d.id === "preset-error-intelligence")!;
    for (const panel of errorIntel.panels) {
      expect(panel.query).toContain("$service");
    }
  });

  it("re-interpolates and refetches in PanelWrapper when variableValues changes", () => {
    const panel: Panel = {
      id: "p-total-events",
      title: "Ingested Events",
      type: "stat",
      query: 'from events | where service = "$service" and environment = "$environment" | summarize count()',
      position: { x: 0, y: 0, w: 3, h: 3 },
    };

    render(
      <PanelWrapper panel={panel}>
        {() => <div>ok</div>}
      </PanelWrapper>
    );

    expect(mockUseQueryEvents).toHaveBeenLastCalledWith(
      "from events | where timestamp >= ago(1h) | where 1=1 and 1=1 | summarize count()",
      {},
      500,
      true,
      undefined,
      undefined
    );

    act(() => {
      useDashboardStore.getState().setVariableValue("environment", "production");
    });

    expect(mockUseQueryEvents).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where 1=1 and environment = "production" | summarize count()',
      {},
      500,
      true,
      undefined,
      undefined
    );

    act(() => {
      useDashboardStore.getState().setVariableValue("service", "checkout-api");
    });

    expect(mockUseQueryEvents).toHaveBeenLastCalledWith(
      'from events | where timestamp >= ago(1h) | where service = "checkout-api" and environment = "production" | summarize count()',
      {},
      500,
      true,
      undefined,
      undefined
    );
  });

  it("relabels p-5xx-rate to '5xx Server Errors' with count unit and honors explicit units in GaugePanel", () => {
    const httpHealth = STARTER_PRESETS.find((d) => d.id === "preset-http-health")!;
    const gaugePanel = httpHealth.panels.find((p) => p.id === "p-5xx-rate")!;

    expect(gaugePanel.title).toBe("5xx Server Errors");
    expect(gaugePanel.visualization?.unit).toBe("count");

    const { rerender } = render(<GaugePanel panel={gaugePanel} />);
    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.getByText("count")).toBeTruthy();
    expect(screen.queryByText("%")).toBeNull();

    // Missing unit should NOT default to "%"
    rerender(
      <GaugePanel
        panel={{
          ...gaugePanel,
          visualization: { gaugeMin: 0, gaugeMax: 100 },
        }}
      />
    );
    expect(screen.queryByText("%")).toBeNull();
    expect(screen.queryByText("count")).toBeNull();

    // Explicit percent unit renders "%"
    rerender(
      <GaugePanel
        panel={{
          ...gaugePanel,
          visualization: { unit: "percent", gaugeMin: 0, gaugeMax: 100 },
        }}
      />
    );
    expect(screen.getByText("%")).toBeTruthy();
  });
});
