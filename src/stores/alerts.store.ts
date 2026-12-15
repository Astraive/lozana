import { create } from "zustand";
import {
  createCortexChannel,
  createCortexMonitor,
  deleteCortexChannel,
  deleteCortexMonitor,
  listCortexAlertHistory,
  listCortexChannels,
  listCortexMonitors,
  silenceCortexMonitor,
  testCortexChannel,
  unsilenceCortexMonitor,
  updateCortexChannel,
  updateCortexMonitor,
  type CortexAlertWSMessage,
} from "@/lib/api/cortex-alerts";
import type {
  AlertEvaluationRecord,
  AlertMonitor,
  AlertMonitorInput,
  NotificationChannel,
  NotificationChannelInput,
  NotificationDeliveryRecord,
} from "@/types/alerts";

const PRESET_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const PRESET_ALERT_MONITORS: AlertMonitor[] = [
  {
    id: "preset-high-error-rate",
    name: "High Error Rate",
    description: "Detects when error event volume exceeds normal thresholds",
    query: 'from events | where level = "error" | summarize count()',
    operator: ">",
    threshold: 100,
    recoveryThreshold: 70,
    window: "1m",
    intervalSeconds: 60,
    severity: "critical",
    enabled: true,
    icon: "shield",
    channelIds: [],
    state: "pending",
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
    recoveryThreshold: null,
    window: "10m",
    intervalSeconds: 60,
    severity: "critical",
    enabled: true,
    icon: "zap",
    channelIds: [],
    state: "pending",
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
    recoveryThreshold: null,
    window: "1m",
    intervalSeconds: 300,
    severity: "warning",
    enabled: true,
    icon: "clock",
    channelIds: [],
    state: "pending",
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
    recoveryThreshold: null,
    window: "none",
    intervalSeconds: 300,
    severity: "critical",
    enabled: true,
    icon: "activity",
    channelIds: [],
    state: "pending",
    isPreset: true,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
  },
];

function createLocalMonitorId(): string {
  return "mon-" + Math.random().toString(36).substring(2, 9) + "-" + Date.now().toString(36);
}

interface AlertsStoreState {
  monitors: AlertMonitor[];
  channels: NotificationChannel[];
  history: AlertEvaluationRecord[];
  cortexSynced: boolean;
  isSyncing: boolean;
  syncError: string | null;

  syncFromCortex: () => Promise<boolean>;
  setOfflineFallback: () => void;
  applyWebSocketUpdate: (msg: CortexAlertWSMessage) => void;

  // Monitor actions (Cortex-backed when synced, local fallback when offline)
  addMonitor: (input: Partial<AlertMonitorInput> & Pick<AlertMonitorInput, "name" | "query">) => Promise<AlertMonitor>;
  updateMonitor: (id: string, updates: Partial<AlertMonitorInput>) => Promise<AlertMonitor | null>;
  duplicateMonitor: (id: string) => Promise<AlertMonitor | null>;
  toggleMonitor: (id: string) => Promise<void>;
  deleteMonitor: (id: string) => Promise<void>;
  silenceMonitor: (id: string, durationMinutes: number, reason?: string) => Promise<AlertMonitor | null>;
  unsilenceMonitor: (id: string) => Promise<AlertMonitor | null>;
  resetPresets: () => void;

  // Notification channel actions (Cortex-backed)
  addChannel: (input: NotificationChannelInput) => Promise<NotificationChannel>;
  updateChannel: (id: string, input: NotificationChannelInput) => Promise<NotificationChannel>;
  deleteChannel: (id: string) => Promise<void>;
  testChannel: (id: string) => Promise<NotificationDeliveryRecord>;
}

function buildMonitorInput(
  input: Partial<AlertMonitorInput> & Pick<AlertMonitorInput, "name" | "query">,
  base?: AlertMonitor,
): AlertMonitorInput {
  return {
    name: input.name.trim() || base?.name || "Untitled Monitor",
    description: input.description !== undefined ? input.description.trim() : (base?.description ?? ""),
    query: input.query.trim() || base?.query || "",
    operator: input.operator ?? base?.operator ?? ">",
    threshold:
      typeof input.threshold === "number" && Number.isFinite(input.threshold)
        ? input.threshold
        : (base?.threshold ?? 0),
    recoveryThreshold:
      input.recoveryThreshold !== undefined ? input.recoveryThreshold : (base?.recoveryThreshold ?? null),
    window: input.window ?? base?.window ?? "5m",
    intervalSeconds: input.intervalSeconds ?? base?.intervalSeconds ?? 60,
    severity: input.severity ?? base?.severity ?? "warning",
    enabled: input.enabled ?? base?.enabled ?? true,
    icon: input.icon ?? base?.icon ?? "bell",
    channelIds: input.channelIds ?? base?.channelIds ?? [],
  };
}

export const useAlertsStore = create<AlertsStoreState>()((set, get) => ({
  monitors: PRESET_ALERT_MONITORS,
  channels: [],
  history: [],
  cortexSynced: false,
  isSyncing: false,
  syncError: null,

  syncFromCortex: async () => {
    set({ isSyncing: true, syncError: null });
    try {
      const [monitors, channels, history] = await Promise.all([
        listCortexMonitors(),
        listCortexChannels(),
        listCortexAlertHistory(100),
      ]);
      set({
        monitors,
        channels,
        history,
        cortexSynced: true,
        isSyncing: false,
        syncError: null,
      });
      return true;
    } catch (err: unknown) {
      set({
        cortexSynced: false,
        isSyncing: false,
        syncError: err instanceof Error ? err.message : "Failed to sync with Cortex",
      });
      return false;
    }
  },

  setOfflineFallback: () => {
    set((state) => ({
      cortexSynced: false,
      isSyncing: false,
      monitors: state.monitors.length > 0 ? state.monitors : PRESET_ALERT_MONITORS,
    }));
  },

  applyWebSocketUpdate: (msg) => {
    set((state) => {
      let monitors = state.monitors;
      let history = state.history;

      if (msg.event === "monitor_deleted" && msg.monitorId) {
        monitors = monitors.filter((m) => m.id !== msg.monitorId);
      } else if (msg.monitor) {
        const idx = monitors.findIndex((m) => m.id === msg.monitor!.id);
        if (idx >= 0) {
          monitors = monitors.map((m) => (m.id === msg.monitor!.id ? msg.monitor! : m));
        } else {
          monitors = [...monitors, msg.monitor];
        }
      }

      if (msg.evaluation && msg.evaluation.transitioned) {
        const exists = history.some((h) => h.id === msg.evaluation!.id);
        if (!exists) {
          history = [msg.evaluation, ...history].slice(0, 200);
        }
      }

      return { monitors, history };
    });
  },

  addMonitor: async (input) => {
    const normalized = buildMonitorInput(input);
    if (get().cortexSynced) {
      const created = await createCortexMonitor(normalized);
      set((state) => ({
        monitors: state.monitors.some((m) => m.id === created.id)
          ? state.monitors.map((m) => (m.id === created.id ? created : m))
          : [...state.monitors, created],
      }));
      return created;
    }

    const now = new Date().toISOString();
    const local: AlertMonitor = {
      id: createLocalMonitorId(),
      name: normalized.name,
      description: normalized.description,
      query: normalized.query,
      operator: normalized.operator,
      threshold: normalized.threshold,
      recoveryThreshold: normalized.recoveryThreshold ?? null,
      window: normalized.window,
      intervalSeconds: normalized.intervalSeconds ?? 60,
      severity: normalized.severity,
      enabled: normalized.enabled,
      icon: normalized.icon,
      channelIds: normalized.channelIds ?? [],
      state: "pending",
      isPreset: false,
      createdAt: now,
      updatedAt: now,
    };
    set((state) => ({ monitors: [...state.monitors, local] }));
    return local;
  },

  updateMonitor: async (id, updates) => {
    const existing = get().monitors.find((m) => m.id === id);
    if (!existing) return null;
    const merged = buildMonitorInput(
      {
        ...existing,
        ...updates,
        name: updates.name ?? existing.name,
        query: updates.query ?? existing.query,
      },
      existing,
    );

    if (get().cortexSynced) {
      const updated = await updateCortexMonitor(id, merged);
      set((state) => ({
        monitors: state.monitors.map((m) => (m.id === id ? updated : m)),
      }));
      return updated;
    }

    const now = new Date().toISOString();
    const localUpdated: AlertMonitor = {
      ...existing,
      ...merged,
      intervalSeconds: merged.intervalSeconds ?? existing.intervalSeconds,
      channelIds: merged.channelIds ?? existing.channelIds,
      updatedAt: now,
    };
    set((state) => ({
      monitors: state.monitors.map((m) => (m.id === id ? localUpdated : m)),
    }));
    return localUpdated;
  },

  duplicateMonitor: async (id) => {
    const target = get().monitors.find((m) => m.id === id);
    if (!target) return null;
    return get().addMonitor({
      name: `${target.name} (Copy)`,
      description: target.description,
      query: target.query,
      operator: target.operator,
      threshold: target.threshold,
      recoveryThreshold: target.recoveryThreshold,
      window: target.window,
      intervalSeconds: target.intervalSeconds,
      severity: target.severity,
      enabled: target.enabled,
      icon: target.icon,
      channelIds: [...target.channelIds],
    });
  },

  toggleMonitor: async (id) => {
    const target = get().monitors.find((m) => m.id === id);
    if (!target) return;
    await get().updateMonitor(id, { enabled: !target.enabled });
  },

  deleteMonitor: async (id) => {
    if (get().cortexSynced) {
      await deleteCortexMonitor(id);
    }
    set((state) => ({
      monitors: state.monitors.filter((m) => m.id !== id),
    }));
  },

  silenceMonitor: async (id, durationMinutes, reason) => {
    if (get().cortexSynced) {
      const { monitor } = await silenceCortexMonitor(id, durationMinutes, reason);
      set((state) => ({
        monitors: state.monitors.map((m) => (m.id === id ? monitor : m)),
      }));
      return monitor;
    }
    const endsAt = new Date(Date.now() + durationMinutes * 60_000).toISOString();
    let updated: AlertMonitor | null = null;
    set((state) => ({
      monitors: state.monitors.map((m) => {
        if (m.id !== id) return m;
        updated = { ...m, silencedUntil: endsAt };
        return updated;
      }),
    }));
    return updated;
  },

  unsilenceMonitor: async (id) => {
    if (get().cortexSynced) {
      const monitor = await unsilenceCortexMonitor(id);
      set((state) => ({
        monitors: state.monitors.map((m) => (m.id === id ? monitor : m)),
      }));
      return monitor;
    }
    let updated: AlertMonitor | null = null;
    set((state) => ({
      monitors: state.monitors.map((m) => {
        if (m.id !== id) return m;
        updated = { ...m, silencedUntil: null };
        return updated;
      }),
    }));
    return updated;
  },

  resetPresets: () => {
    set({ monitors: PRESET_ALERT_MONITORS });
  },

  addChannel: async (input) => {
    const created = await createCortexChannel(input);
    set((state) => ({ channels: [...state.channels, created] }));
    return created;
  },

  updateChannel: async (id, input) => {
    const updated = await updateCortexChannel(id, input);
    set((state) => ({
      channels: state.channels.map((ch) => (ch.id === id ? updated : ch)),
    }));
    return updated;
  },

  deleteChannel: async (id) => {
    await deleteCortexChannel(id);
    set((state) => ({
      channels: state.channels.filter((ch) => ch.id !== id),
    }));
  },

  testChannel: async (id) => {
    return testCortexChannel(id);
  },
}));
