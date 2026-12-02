import { describe, it, expect } from "vitest";
import {
  STARTER_PRESETS,
  exportDashboardJson,
  importDashboardJson,
} from "@/lib/storage/dashboard-storage";

describe("Dashboard Storage & Starter Presets", () => {
  it("provides 4 comprehensive starter presets", () => {
    expect(STARTER_PRESETS.length).toBe(4);

    const ids = STARTER_PRESETS.map((p) => p.id);
    expect(ids).toContain("preset-system-overview");
    expect(ids).toContain("preset-http-health");
    expect(ids).toContain("preset-error-intelligence");
    expect(ids).toContain("preset-collector-infra");

    for (const preset of STARTER_PRESETS) {
      expect(preset.title).toBeTruthy();
      expect(preset.panels.length).toBeGreaterThan(0);
      for (const panel of preset.panels) {
        expect(panel.id).toBeTruthy();
        expect(panel.type).toBeTruthy();
        expect(panel.position.w).toBeGreaterThan(0);
        expect(panel.position.h).toBeGreaterThan(0);
      }
    }
  });

  it("exports and imports dashboard JSON correctly", () => {
    const original = STARTER_PRESETS[0];
    const json = exportDashboardJson(original);

    expect(typeof json).toBe("string");
    const imported = importDashboardJson(json);

    expect(imported.title).toBe(original.title);
    expect(imported.description).toBe(original.description);
    expect(imported.panels.length).toBe(original.panels.length);
    expect(imported.variables.length).toBe(original.variables.length);
    expect(imported.isPreset).toBe(false);
  });

  it("throws descriptive error for invalid dashboard JSON", () => {
    expect(() => importDashboardJson("invalid json")).toThrow();
    expect(() => importDashboardJson(JSON.stringify({ notADashboard: true }))).toThrow(
      "missing title or panels array"
    );
  });

  it("throws a validation error for malformed panels instead of a TypeError", () => {
    const badPanels = [null, undefined, "panel", 42, []];
    for (const panel of badPanels) {
      expect(() =>
        importDashboardJson(JSON.stringify({ title: "x", panels: [panel] }))
      ).toThrow("Invalid dashboard JSON format");
    }
  });

  it("rejects malformed dashboard, variable, panel, visualization, and position fields", () => {
    const malformedDashboards = [
      { title: 42, panels: [] },
      { title: "x", tags: "system", panels: [] },
      { title: "x", timeRange: 60, panels: [] },
      { title: "x", variables: {}, panels: [] },
      { title: "x", variables: [{ id: "v", name: "v", type: "custom", options: [1] }], panels: [] },
      { title: "x", panels: [{ type: 1 }] },
      { title: "x", panels: [{ title: false }] },
      { title: "x", panels: [{ query: [] }] },
      { title: "x", panels: [{ position: { x: 0, y: 0, w: "6", h: 4 } }] },
      { title: "x", panels: [{ position: [] }] },
      { title: "x", panels: [{ visualization: { sparkline: "yes" } }] },
      { title: "x", panels: [{ visualization: { thresholds: [{ value: "5", color: "red" }] } }] },
    ];

    for (const dashboard of malformedDashboards) {
      expect(() => importDashboardJson(JSON.stringify(dashboard))).toThrow(
        "Invalid dashboard JSON format"
      );
    }
  });
  it("rejects panel dimensions outside the integer grid-unit range", () => {
    const invalidDimensions = [
      { x: 0, y: 0, w: 0, h: 4, field: "w" },
      { x: 0, y: 0, w: 13, h: 4, field: "w" },
      { x: 0, y: 0, w: 1.5, h: 4, field: "w" },
      { x: 0, y: 0, w: 6, h: 0, field: "h" },
      { x: 0, y: 0, w: 6, h: 13, field: "h" },
      { x: 0, y: 0, w: 6, h: 2.5, field: "h" },
    ];

    for (const position of invalidDimensions) {
      expect(() =>
        importDashboardJson(JSON.stringify({ title: "x", panels: [{ position }] }))
      ).toThrow(`panel 1 position.${position.field} must be an integer between 1 and 12`);
    }
  });

  it("rejects duplicate effective panel IDs, including defaulted IDs", () => {
    expect(() =>
      importDashboardJson(JSON.stringify({
        title: "x",
        panels: [{}, { id: "panel-1" }],
      }))
    ).toThrow('panel 2 id "panel-1" is duplicated');

    expect(() =>
      importDashboardJson(JSON.stringify({
        title: "x",
        panels: [{ id: "shared" }, { id: "shared" }],
      }))
    ).toThrow('panel 2 id "shared" is duplicated');
  });

  it("normalizes supported omitted dashboard and panel fields", () => {
    const imported = importDashboardJson(JSON.stringify({ title: "Minimal", panels: [{}] }));

    expect(imported.tags).toEqual([]);
    expect(imported.timeRange).toBe("1h");
    expect(imported.variables).toEqual([]);
    expect(imported.panels[0]).toMatchObject({
      id: "panel-1",
      title: "Untitled Panel",
      type: "timeseries",
      query: "from events | limit 100",
      position: { x: 0, y: 0, w: 6, h: 4 },
    });
  });
});
