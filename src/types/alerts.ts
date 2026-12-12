export type MonitorSeverity = "critical" | "warning" | "info";

export type MonitorOperator = ">" | ">=" | "<" | "<=" | "=" | "!=";

export type MonitorWindow = "1m" | "5m" | "10m" | "15m" | "1h" | "24h" | "none";

export type MonitorIconKey = "shield" | "zap" | "clock" | "activity" | "bell";

export interface AlertMonitor {
  id: string;
  name: string;
  description: string;
  query: string;
  operator: MonitorOperator;
  threshold: number;
  window: MonitorWindow;
  severity: MonitorSeverity;
  enabled: boolean;
  icon: MonitorIconKey;
  isPreset?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AlertMonitorInput = Omit<
  AlertMonitor,
  "id" | "createdAt" | "updatedAt" | "isPreset"
>;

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
