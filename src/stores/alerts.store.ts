import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AlertMonitor, AlertMonitorInput } from "@/types/alerts";

const PRESET_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const PRESET_ALERT_MONITORS: AlertMonitor[] = [
  {
    id: "preset-high-error-rate",
    name: "High Error Rate",
    description: "Detects when error event volume exceeds normal thresholds",
    query: 'from events | where level = "error" | summarize count()',
    operator: ">",
    threshold: 100,
    window: "1m",
    severity: "critical",
    enabled: true,
    icon: "shield",
    isPreset: true,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
  },
  {
    id: "preset-payment-failures",
    name: "Payment Failures",
    description: "Monitors checkout payment failure events",
    query: 'from events | where event = "checkout_payment_failed" | summarize count()',
    operator: ">",
    threshold: 50,
    window: "10m",
    severity: "critical",
    enabled: true,
    icon: "zap",
    isPreset: true,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
  },
  {
    id: "preset-slow-requests",
    name: "Slow Requests",
    description: "Flags requests exceeding 5 second response time",
    query: "from events | where duration_ms > 5000 | summarize count()",
    operator: ">",
    threshold: 10,
    window: "1m",
    severity: "warning",
    enabled: true,
    icon: "clock",
    isPreset: true,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
  },
  {
    id: "preset-collector-drops",
    name: "Collector Drops",
    description: "Alerts when events are being dropped by the pipeline",
    query: 'from events | where event_state = "dropped" | summarize count()',
    operator: ">",
    threshold: 0,
    window: "none",
    severity: "critical",
    enabled: true,
    icon: "activity",
    isPreset: true,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
  },
];

function createMonitorId(): string {
  return "mon-" + Math.random().toString(36).substring(2, 9) + "-" + Date.now().toString(36);
}

interface AlertsStoreState {
  monitors: AlertMonitor[];

  addMonitor: (input: Partial<AlertMonitorInput> & Pick<AlertMonitorInput, "name" | "query">) => string;
  updateMonitor: (id: string, updates: Partial<AlertMonitorInput>) => void;
  duplicateMonitor: (id: string) => string;
  toggleMonitor: (id: string) => void;
  deleteMonitor: (id: string) => void;
  resetPresets: () => void;
}

export const useAlertsStore = create<AlertsStoreState>()(
  persist(
    (set, get) => ({
      monitors: PRESET_ALERT_MONITORS,

      addMonitor: (input) => {
        const id = createMonitorId();
        const now = new Date().toISOString();
        const next: AlertMonitor = {
          id,
          name: input.name.trim() || "Untitled Monitor",
          description: input.description?.trim() ?? "",
          query: input.query.trim(),
          operator: input.operator ?? ">",
          threshold: typeof input.threshold === "number" && Number.isFinite(input.threshold) ? input.threshold : 0,
          window: input.window ?? "5m",
          severity: input.severity ?? "warning",
          enabled: input.enabled ?? true,
          icon: input.icon ?? "bell",
          isPreset: false,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          monitors: [...state.monitors, next],
        }));
        return id;
      },

      updateMonitor: (id, updates) => {
        const now = new Date().toISOString();
        set((state) => ({
          monitors: state.monitors.map((monitor) =>
            monitor.id === id
              ? {
                  ...monitor,
                  ...updates,
                  name: updates.name !== undefined ? updates.name.trim() || monitor.name : monitor.name,
                  description: updates.description !== undefined ? updates.description.trim() : monitor.description,
                  query: updates.query !== undefined ? updates.query.trim() || monitor.query : monitor.query,
                  updatedAt: now,
                }
              : monitor,
          ),
        }));
      },

      duplicateMonitor: (id) => {
        const target = get().monitors.find((m) => m.id === id);
        if (!target) return "";
        const nextId = createMonitorId();
        const now = new Date().toISOString();
        const copy: AlertMonitor = {
          ...target,
          id: nextId,
          name: `${target.name} (Copy)`,
          isPreset: false,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          monitors: [...state.monitors, copy],
        }));
        return nextId;
      },

      toggleMonitor: (id) => {
        const now = new Date().toISOString();
        set((state) => ({
          monitors: state.monitors.map((monitor) =>
            monitor.id === id
              ? { ...monitor, enabled: !monitor.enabled, updatedAt: now }
              : monitor,
          ),
        }));
      },

      deleteMonitor: (id) => {
        set((state) => ({
          monitors: state.monitors.filter((monitor) => monitor.id !== id),
        }));
      },

      resetPresets: () => {
        set({ monitors: PRESET_ALERT_MONITORS });
      },
    }),
    {
      name: "loza-alerts-store",
      partialize: (state) => ({
        monitors: state.monitors,
      }),
    },
  ),
);
