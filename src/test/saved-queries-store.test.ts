// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDashboardStore } from "@/stores/dashboard.store";
import {
  normalizeTags,
  parseTagsInput,
  useSavedQueriesStore,
} from "@/stores/saved-queries.store";

const initialDashboardState = useDashboardStore.getState();

describe("Saved queries store", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
  });

  afterEach(() => {
    window.localStorage.clear();
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
  });

  it("starts empty and does not auto-migrate panels from useDashboardStore", () => {
    const activeDashboard = useDashboardStore.getState().getActiveDashboard();
    expect(activeDashboard?.panels.length).toBeGreaterThan(0);
    expect(useSavedQueriesStore.getState().queries).toEqual([]);
  });

  it("supports addQuery, updateQuery, getQueryById, and deleteQuery with normalized tags", () => {
    const created = useSavedQueriesStore.getState().addQuery({
      name: "  Production Error Spike  ",
      description: "  Errors by service  ",
      query: '  from events | where level = "error"  ',
      tags: [" errors ", "prod", "ERRORS", ""],
    });

    expect(created.id).toMatch(/^sq-/);
    expect(created.name).toBe("Production Error Spike");
    expect(created.description).toBe("Errors by service");
    expect(created.query).toBe('from events | where level = "error"');
    expect(created.tags).toEqual(["errors", "prod"]);
    expect(created.createdAt).toBeTruthy();
    expect(created.updatedAt).toBe(created.createdAt);
    expect(useSavedQueriesStore.getState().getQueryById(created.id)).toEqual(created);

    useSavedQueriesStore.getState().updateQuery(created.id, {
      name: "Fatal & Error Spike",
      tags: ["errors", "fatal", "prod"],
    });

    const updated = useSavedQueriesStore.getState().getQueryById(created.id);
    expect(updated?.name).toBe("Fatal & Error Spike");
    expect(updated?.description).toBe("Errors by service");
    expect(updated?.query).toBe('from events | where level = "error"');
    expect(updated?.tags).toEqual(["errors", "fatal", "prod"]);
    expect(updated?.createdAt).toBe(created.createdAt);

    useSavedQueriesStore.getState().deleteQuery(created.id);
    expect(useSavedQueriesStore.getState().queries).toEqual([]);
    expect(useSavedQueriesStore.getState().getQueryById(created.id)).toBeUndefined();
  });

  it("persists saved queries under loza-saved-queries in localStorage and rehydrates", async () => {
    const created = useSavedQueriesStore.getState().addQuery({
      name: "HTTP 5xx Breakdown",
      description: "Server errors",
      query: "from events | where status_code >= 500",
      tags: ["http"],
    });

    const raw = window.localStorage.getItem("loza-saved-queries");
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!);
    expect(parsed.state.queries).toHaveLength(1);
    expect(parsed.state.queries[0].id).toBe(created.id);

    useSavedQueriesStore.setState({ queries: [] });
    window.localStorage.setItem("loza-saved-queries", raw!);
    await useSavedQueriesStore.persist.rehydrate();

    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(useSavedQueriesStore.getState().queries[0].name).toBe("HTTP 5xx Breakdown");
  });

  it("leaves useDashboardStore dashboards and panels untouched on add, update, and delete", () => {
    const panelsBefore = structuredClone(
      useDashboardStore.getState().dashboards.map((d) => ({
        id: d.id,
        panels: d.panels,
      }))
    );

    const created = useSavedQueriesStore.getState().addQuery({
      name: "Unhandled Panics",
      query: 'from events | where error.stack != ""',
      tags: ["errors"],
    });

    useSavedQueriesStore.getState().updateQuery(created.id, {
      name: "Unhandled Panics (Updated)",
    });

    useSavedQueriesStore.getState().deleteQuery(created.id);

    const panelsAfter = useDashboardStore.getState().dashboards.map((d) => ({
      id: d.id,
      panels: d.panels,
    }));

    expect(panelsAfter).toEqual(panelsBefore);
  });

  it("normalizes and parses comma-separated tag inputs", () => {
    expect(normalizeTags(["  http ", "latency", "HTTP", " "])).toEqual([
      "http",
      "latency",
    ]);
    expect(parseTagsInput("errors, prod, , errors, http")).toEqual([
      "errors",
      "prod",
      "http",
    ]);
  });
});
