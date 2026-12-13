import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Dashboard, Panel } from "@/types/dashboard";
import { STARTER_PRESETS } from "@/lib/storage/dashboard-storage";

export const MAX_VARIABLE_REGEX_CACHE = 128;

interface VariableRegexSet {
  conditionSimple: RegExp;
  conditionWrapped: RegExp;
  tokenSimple: RegExp;
  tokenWrapped: RegExp;
}

const variableRegexCache = new Map<string, VariableRegexSet>();

/** Escape a literal string so it can be embedded safely in a RegExp pattern. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampGridDimension(value: number): number {
  return Math.max(1, Math.min(12, Math.round(value)));
}

function getVariableRegexSet(key: string): VariableRegexSet {
  const cached = variableRegexCache.get(key);
  if (cached) {
    return cached;
  }

  const escapedKey = escapeRegExp(key);
  const compiled: VariableRegexSet = {
    conditionSimple: new RegExp(`(?<![\\w])${escapedKey}\\s*=\\s*"\\$${escapedKey}"`, "gi"),
    conditionWrapped: new RegExp(
      `(?<![\\w])${escapedKey}\\s*=\\s*"\\$\\{${escapedKey}\\}"`,
      "gi"
    ),
    tokenSimple: new RegExp(`\\$${escapedKey}\\b`, "g"),
    tokenWrapped: new RegExp(`\\$\\{${escapedKey}\\}`, "g"),
  };

  if (variableRegexCache.size >= MAX_VARIABLE_REGEX_CACHE) {
    const oldestKey = variableRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      variableRegexCache.delete(oldestKey);
    }
  }
  variableRegexCache.set(key, compiled);
  return compiled;
}

export function getVariableRegexCacheSize(): number {
  return variableRegexCache.size;
}

export function clearVariableRegexCache(): void {
  variableRegexCache.clear();
}

/**
 * Pure interpolation helper used by both `useDashboardStore.interpolateQuery`
 * and `PanelWrapper` (which subscribes directly to `variableValues`).
 */
export function interpolateDashboardQuery(
  query: string,
  variableValues: Record<string, string>
): string {
  let result = query;

  for (const [key, val] of Object.entries(variableValues)) {
    const regexSet = getVariableRegexSet(key);
    if (!val || val === "all") {
      // An "all" variable means "no filter": neutralize its condition
      // wherever it occurs, including as a non-leading term of a compound
      // predicate (e.g. `where level = "error" and service = "$service"`).
      // Replacing the condition itself with a tautology keeps the query
      // valid in any position and under either AND or OR.
      result = result.replace(regexSet.conditionSimple, "1=1");
      result = result.replace(regexSet.conditionWrapped, "1=1");
    }

    // Replace $var and ${var}. Function replacements keep `$` sequences
    // in values (e.g. `$&`, `$'`, `$1`, `$$`) strictly literal.
    result = result.replace(regexSet.tokenSimple, () => val);
    result = result.replace(regexSet.tokenWrapped, () => val);
  }

  return result;
}

function pruneVariableValues(
  dashboards: Dashboard[],
  variableValues: Record<string, string>
): Record<string, string> {
  const validNames = new Set<string>();
  for (const dashboard of dashboards) {
    for (const variable of dashboard.variables ?? []) {
      if (variable.name) {
        validNames.add(variable.name);
      }
    }
  }

  const pruned: Record<string, string> = {};
  for (const [key, value] of Object.entries(variableValues)) {
    if (validNames.has(key)) {
      pruned[key] = value;
    }
  }
  return pruned;
}

interface DashboardStoreState {
  dashboards: Dashboard[];
  activeDashboardId: string;
  variableValues: Record<string, string>;
  isEditingLayout: boolean;

  // Dashboard actions
  addDashboard: (d: Partial<Dashboard>) => string;
  updateDashboard: (id: string, updates: Partial<Dashboard>) => void;
  deleteDashboard: (id: string) => void;
  duplicateDashboard: (id: string) => string;
  setActiveDashboardId: (id: string) => void;
  resetToPresets: () => void;

  // Panel actions
  addPanelToActiveDashboard: (panel: Omit<Panel, "id">) => string;
  updatePanelInActiveDashboard: (panelId: string, updates: Partial<Panel>) => void;
  removePanelFromActiveDashboard: (panelId: string) => void;
  duplicatePanelInActiveDashboard: (panelId: string) => void;
  movePanelInActiveDashboard: (panelId: string, direction: "earlier" | "later") => void;
  resizePanelInActiveDashboard: (panelId: string, size: { w?: number; h?: number }) => void;

  // Variable actions
  setVariableValue: (name: string, value: string) => void;
  setIsEditingLayout: (editing: boolean) => void;
  getActiveDashboard: () => Dashboard | undefined;
  interpolateQuery: (query: string) => string;
}

export const useDashboardStore = create<DashboardStoreState>()(
  persist(
    (set, get) => ({
      dashboards: STARTER_PRESETS,
      activeDashboardId: STARTER_PRESETS[0].id,
      variableValues: {
        service: "all",
        environment: "all",
      },
      isEditingLayout: false,

      addDashboard: (d) => {
        const id = "dash-" + Math.random().toString(36).substring(2, 9);
        const newDashboard: Dashboard = {
          id,
          title: d.title || "Untitled Dashboard",
          description: d.description || "",
          tags: d.tags || [],
          timeRange: d.timeRange || "1h",
          variables: d.variables || [],
          panels: d.panels || [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isPreset: false,
        };
        set((s) => ({
          dashboards: [...s.dashboards, newDashboard],
          activeDashboardId: id,
        }));
        return id;
      },

      updateDashboard: (id, updates) => {
        set((s) => {
          const nextDashboards = s.dashboards.map((d) =>
            d.id === id ? { ...d, ...updates, updatedAt: new Date().toISOString() } : d
          );
          return {
            dashboards: nextDashboards,
            variableValues: pruneVariableValues(nextDashboards, s.variableValues),
          };
        });
      },

      deleteDashboard: (id) => {
        const remaining = get().dashboards.filter((d) => d.id !== id);
        const fallback = remaining.length > 0 ? remaining[0].id : "";
        const nextDashboards = remaining.length > 0 ? remaining : STARTER_PRESETS;
        set({
          dashboards: nextDashboards,
          activeDashboardId:
            get().activeDashboardId === id
              ? fallback || STARTER_PRESETS[0].id
              : get().activeDashboardId,
          variableValues: pruneVariableValues(nextDashboards, get().variableValues),
        });
      },

      duplicateDashboard: (id) => {
        const existing = get().dashboards.find((d) => d.id === id);
        if (!existing) return "";

        const nextId = "dash-" + Math.random().toString(36).substring(2, 9);
        const copy: Dashboard = {
          ...existing,
          id: nextId,
          title: `${existing.title} (Copy)`,
          isPreset: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        set((s) => ({
          dashboards: [...s.dashboards, copy],
          activeDashboardId: nextId,
        }));
        return nextId;
      },

      setActiveDashboardId: (activeDashboardId) => set({ activeDashboardId }),

      resetToPresets: () => {
        set((s) => ({
          dashboards: STARTER_PRESETS,
          activeDashboardId: STARTER_PRESETS[0].id,
          variableValues: pruneVariableValues(STARTER_PRESETS, s.variableValues),
        }));
      },

      addPanelToActiveDashboard: (panel) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return "";

        const panelId = "p-" + Math.random().toString(36).substring(2, 9);
        const newPanel: Panel = {
          id: panelId,
          title: panel.title || "New Panel",
          type: panel.type || "timeseries",
          query: panel.query || "from events | limit 100",
          description: panel.description,
          content: panel.content,
          position: panel.position || { x: 0, y: 100, w: 6, h: 4 },
          visualization: panel.visualization,
        };

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? { ...d, panels: [...d.panels, newPanel], updatedAt: new Date().toISOString() }
              : d
          ),
        }));

        return panelId;
      },

      updatePanelInActiveDashboard: (panelId, updates) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return;

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? {
                  ...d,
                  panels: d.panels.map((p) => (p.id === panelId ? { ...p, ...updates } : p)),
                  updatedAt: new Date().toISOString(),
                }
              : d
          ),
        }));
      },

      removePanelFromActiveDashboard: (panelId) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return;

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? {
                  ...d,
                  panels: d.panels.filter((p) => p.id !== panelId),
                  updatedAt: new Date().toISOString(),
                }
              : d
          ),
        }));
      },

      duplicatePanelInActiveDashboard: (panelId) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return;

        const target = activeDash.panels.find((p) => p.id === panelId);
        if (!target) return;

        const nextId = "p-" + Math.random().toString(36).substring(2, 9);
        const copy: Panel = {
          ...target,
          id: nextId,
          title: `${target.title} (Copy)`,
          position: { ...target.position, y: target.position.y + target.position.h },
        };

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? { ...d, panels: [...d.panels, copy], updatedAt: new Date().toISOString() }
              : d
          ),
        }));
      },

      movePanelInActiveDashboard: (panelId, direction) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return;

        const index = activeDash.panels.findIndex((p) => p.id === panelId);
        if (index === -1) return;

        const targetIndex = direction === "earlier" ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= activeDash.panels.length) return;

        const reordered = [...activeDash.panels];
        const [moved] = reordered.splice(index, 1);
        reordered.splice(targetIndex, 0, moved);

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? { ...d, panels: reordered, updatedAt: new Date().toISOString() }
              : d
          ),
        }));
      },

      resizePanelInActiveDashboard: (panelId, size) => {
        const activeDash = get().getActiveDashboard();
        if (!activeDash) return;

        set((s) => ({
          dashboards: s.dashboards.map((d) =>
            d.id === activeDash.id
              ? {
                  ...d,
                  panels: d.panels.map((p) =>
                    p.id === panelId
                      ? {
                          ...p,
                          position: {
                            ...p.position,
                            ...(size.w !== undefined ? { w: clampGridDimension(size.w) } : {}),
                            ...(size.h !== undefined ? { h: clampGridDimension(size.h) } : {}),
                          },
                        }
                      : p
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : d
          ),
        }));
      },

      setVariableValue: (name, value) => {
        set((s) => ({
          variableValues: pruneVariableValues(s.dashboards, {
            ...s.variableValues,
            [name]: value,
          }),
        }));
      },

      setIsEditingLayout: (isEditingLayout) => set({ isEditingLayout }),

      getActiveDashboard: () => {
        const activeId = get().activeDashboardId;
        return get().dashboards.find((d) => d.id === activeId) || get().dashboards[0];
      },

      interpolateQuery: (query: string) => {
        return interpolateDashboardQuery(query, get().variableValues);
      },
    }),
    {
      name: "loza-dashboard-store",
      partialize: (state) => ({
        dashboards: state.dashboards,
        activeDashboardId: state.activeDashboardId,
        variableValues: state.variableValues,
      }),
    }
  )
);
