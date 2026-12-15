export type MonitorSeverity = "critical" | "warning" | "info";

export type MonitorOperator = ">" | ">=" | "<" | "<=" | "=" | "!=";

export type MonitorWindow = "1m" | "5m" | "10m" | "15m" | "1h" | "24h" | "none";

export type MonitorIconKey = "shield" | "zap" | "clock" | "activity" | "bell";

export type MonitorState = "ok" | "pending" | "firing" | "resolved" | "error";

export type NotificationChannelType = "slack" | "pagerduty" | "email" | "webhook";

export interface AlertMonitor {
  id: string;
  name: string;
  description: string;
  query: string;
  operator: MonitorOperator;
  threshold: number;
  recoveryThreshold?: number | null;
  window: MonitorWindow;
  intervalSeconds: number;
  severity: MonitorSeverity;
  enabled: boolean;
  icon: MonitorIconKey;
  channelIds: string[];
  state: MonitorState;
  lastValue?: number | null;
  lastEvaluatedAt?: string | null;
  lastTransitionAt?: string | null;
  lastError?: string;
  incidentId?: string;
  silencedUntil?: string | null;
  isPreset?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AlertMonitorInput {
  name: string;
  description: string;
  query: string;
  operator: MonitorOperator;
  threshold: number;
  recoveryThreshold?: number | null;
  window: MonitorWindow;
  intervalSeconds?: number;
  severity: MonitorSeverity;
  enabled: boolean;
  icon: MonitorIconKey;
  channelIds?: string[];
}

export type MonitorEvaluationStatus =
  | "idle"
  | "running"
  | "ok"
  | "breaching"
  | "error";

export interface MonitorEvaluationResult {
  status: MonitorEvaluationStatus;
  value: number | null;
  evaluatedAt: string | null;
  durationMs?: number;
  error?: string;
}

export interface NotificationChannel {
  id: string;
  name: string;
  type: NotificationChannelType;
  enabled: boolean;
  config: Record<string, unknown>;
  secretKeys?: string[];
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationChannelInput {
  name: string;
  type: NotificationChannelType;
  enabled: boolean;
  config: Record<string, unknown>;
  secrets?: Record<string, string>;
}

export interface AlertEvaluationRecord {
  id: string;
  monitorId: string;
  monitorName: string;
  severity: MonitorSeverity;
  state: MonitorState;
  previousState: MonitorState;
  transitioned: boolean;
  value: number | null;
  threshold: number;
  durationMs: number;
  error?: string;
  incidentId?: string;
  silenced: boolean;
  evaluatedAt: string;
}

export interface NotificationDeliveryRecord {
  id: string;
  monitorId: string;
  evaluationId?: string;
  channelId: string;
  channelName: string;
  channelType: NotificationChannelType;
  eventType: string;
  status: "delivered" | "failed" | "suppressed";
  attempts: number;
  httpStatus?: number;
  error?: string;
  deliveredAt: string;
}

export interface AlertSilenceRecord {
  id: string;
  monitorId: string;
  reason?: string;
  createdBy?: string;
  startsAt: string;
  endsAt: string;
  createdAt: string;
}
