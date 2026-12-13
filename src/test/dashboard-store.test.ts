import { describe, it, expect, afterEach } from "vitest";
import {
  MAX_VARIABLE_REGEX_CACHE,
  clearVariableRegexCache,
  getVariableRegexCacheSize,
  useDashboardStore,
} from "@/stores/dashboard.store";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

const interpolate = (query: string) => useDashboardStore.getState().interpolateQuery(query);

describe("Dashboard store: interpolateQuery", () => {
  afterEach(() => {
    useDashboardStore.setState({ variableValues: {} });
  });

  it("does not throw when a variable name contains regex metacharacters", () => {
    useDashboardStore.setState({ variableValues: { "ser[vice": "all" } });

    expect(() => interpolate('from events | where ser[vice = "$ser[vice"')).not.toThrow();
  });

  it("removes the $var where-filter for an 'all' variable with a metacharacter name", () => {
    useDashboardStore.setState({ variableValues: { "ser[vice": "all" } });

    expect(interpolate('from events | where ser[vice = "$ser[vice"')).toBe(
      "from events | where 1=1"
    );
  });

  it("removes the ${var} where-filter for an 'all' variable with a metacharacter name", () => {
    useDashboardStore.setState({ variableValues: { "ser[vice": "all" } });

    expect(interpolate('from events | where ser[vice = "${ser[vice}"')).toBe(
      "from events | where 1=1"
    );
  });

  it("still replaces $var and ${var} for a metacharacter variable name", () => {
    useDashboardStore.setState({ variableValues: { "ser[vice": "checkout" } });

    expect(
      interpolate('from events | where service = "$ser[vice" and env = "${ser[vice}"')
    ).toBe('from events | where service = "checkout" and env = "checkout"');
  });

  it("keeps ordinary variable names working", () => {
    useDashboardStore.setState({ variableValues: { service: "api", environment: "all" } });

    const result = interpolate(
      'from events | where environment = "${environment}" | where service = "$service"'
    );
    expect(result).toBe("from events | where 1=1 | where service = \"api\"");
  });

  it("drops an 'all' variable filter inside a compound AND predicate", () => {
    useDashboardStore.setState({ variableValues: { service: "all" } });

    expect(interpolate('from events | where level = "error" and service = "$service"')).toBe(
      'from events | where level = "error" and 1=1'
    );
  });

  it("drops an 'all' variable filter when it leads a compound AND predicate", () => {
    useDashboardStore.setState({ variableValues: { service: "all" } });

    expect(interpolate('from events | where service = "$service" and level = "error"')).toBe(
      'from events | where 1=1 and level = "error"'
    );
  });

  it("drops a wrapped ${var} 'all' filter inside a compound OR predicate", () => {
    useDashboardStore.setState({ variableValues: { service: "all" } });

    expect(interpolate('from events | where level = "error" or service = "${service}"')).toBe(
      'from events | where level = "error" or 1=1'
    );
  });

  it("inserts `$` sequences in variable values as literal text for $var", () => {
    const tricky = "x$&y$'z$`w$1v$$u";
    useDashboardStore.setState({ variableValues: { service: tricky } });

    expect(interpolate('from events | where service = "$service"')).toBe(
      'from events | where service = "' + tricky + '"'
    );
  });

  it("inserts `$` sequences in variable values as literal text for ${var}", () => {
    const tricky = "x$&y$'z$`w$1v$$u";
    useDashboardStore.setState({ variableValues: { service: tricky } });

    expect(interpolate('from events | where service = "${service}"')).toBe(
      'from events | where service = "' + tricky + '"'
    );
  });
});

describe("Dashboard store: variable pruning and regex caching", () => {
  afterEach(() => {
    clearVariableRegexCache();
    useDashboardStore.setState({
      dashboards: STARTER_PRESETS,
      activeDashboardId: STARTER_PRESETS[0].id,
      variableValues: { service: "all", environment: "all" },
    });
  });

  it("prunes stale variableValues when dashboards change, delete, or reset", () => {
    const customId = useDashboardStore.getState().addDashboard({
      title: "Custom Metrics",
      variables: [
        {
          id: "var-region",
          name: "region",
          label: "Region",
          type: "textbox",
          defaultValue: "us-east",
        },
        {
          id: "var-cluster",
          name: "cluster",
          label: "Cluster",
          type: "textbox",
          defaultValue: "prod-1",
        },
      ],
    });

    useDashboardStore.getState().setVariableValue("region", "us-west");
    useDashboardStore.getState().setVariableValue("cluster", "prod-2");
    expect(useDashboardStore.getState().variableValues).toMatchObject({
      region: "us-west",
      cluster: "prod-2",
    });

    // Updating the dashboard to drop `cluster` prunes `cluster` from variableValues
    useDashboardStore.getState().updateDashboard(customId, {
      variables: [
        {
          id: "var-region",
          name: "region",
          label: "Region",
          type: "textbox",
          defaultValue: "us-east",
        },
      ],
    });
    expect(useDashboardStore.getState().variableValues).toHaveProperty("region", "us-west");
    expect(useDashboardStore.getState().variableValues).not.toHaveProperty("cluster");

    // Deleting the custom dashboard prunes `region` as well
    useDashboardStore.getState().deleteDashboard(customId);
    expect(useDashboardStore.getState().variableValues).not.toHaveProperty("region");

    // Resetting to presets prunes any leftover stale keys
    useDashboardStore.setState({
      variableValues: { service: "api", stale_var: "orphaned" },
    });
    useDashboardStore.getState().resetToPresets();
    expect(useDashboardStore.getState().variableValues).toEqual({ service: "api" });
  });

  it("caches compiled RegExp sets per variable name with a bounded cache size", () => {
    clearVariableRegexCache();
    useDashboardStore.setState({ variableValues: { service: "api" } });

    expect(interpolate('from events | where service = "$service"')).toBe(
      'from events | where service = "api"'
    );
    expect(getVariableRegexCacheSize()).toBe(1);

    // Repeated interpolation for the same variable reuses the cached entry
    expect(interpolate('from events | where service = "${service}"')).toBe(
      'from events | where service = "api"'
    );
    expect(getVariableRegexCacheSize()).toBe(1);

    // Exceeding MAX_VARIABLE_REGEX_CACHE keeps the cache bounded
    const manyVars: Record<string, string> = {};
    for (let i = 0; i < MAX_VARIABLE_REGEX_CACHE + 25; i++) {
      manyVars[`var_${i}`] = `val_${i}`;
    }
    useDashboardStore.setState({ variableValues: manyVars });
    interpolate("from events | where x = $var_0");
    expect(getVariableRegexCacheSize()).toBe(MAX_VARIABLE_REGEX_CACHE);
  });
});
