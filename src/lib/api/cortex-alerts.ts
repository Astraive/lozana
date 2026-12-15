import {
  deleteCortexJSON,
  fetchCortexJSON,
  getCortexApiKey,
  getCortexUrl,
  postCortexJSON,
  putCortexJSON,
} from "./client";
import type {
  AlertEvaluationRecord,
  AlertMonitor,
  AlertMonitorInput,
  AlertSilenceRecord,
  MonitorIconKey,
  MonitorOperator,
  MonitorSeverity,
  MonitorState,
  MonitorWindow,
  NotificationChannel,
  NotificationChannelInput,
  NotificationChannelType,
  NotificationDeliveryRecord,
} from "@/types/alerts";

interface CortexMonitorDTO {
  id: string;
  name: string;
  description?: string;
  query: string;
  operator: string;
  threshold: number;
  recovery_threshold?: number | null;
  window: string;
  interval_seconds?: number;
  severity: string;
  enabled: boolean;
  icon?: string;
  channel_ids?: string[];
  state?: string;
  last_value?: number | null;
  last_evaluated_at?: string | null;
  last_transition_at?: string | null;
  last_error?: string;
  incident_id?: string;
  silenced_until?: string | null;
  created_at: string;
  updated_at: string;
}

interface CortexChannelDTO {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  config?: Record<string, unknown>;
  secret_keys?: string[];
  has_secret?: boolean;
  created_at: string;
  updated_at: string;
}

interface CortexEvaluationDTO {
  id: string;
  monitor_id: string;
  monitor_name: string;
  severity: string;
  state: string;
  previous_state: string;
  transitioned: boolean;
  value?: number | null;
  threshold: number;
  duration_ms: number;
  error?: string;
  incident_id?: string;
  silenced: boolean;
  evaluated_at: string;
}

interface CortexDeliveryDTO {
  id: string;
  monitor_id: string;
  evaluation_id?: string;
  channel_id: string;
  channel_name: string;
  channel_type: string;
  event_type: string;
  status: "delivered" | "failed" | "suppressed";
  attempts: number;
  http_status?: number;
  error?: string;
  delivered_at: string;
}

interface CortexSilenceDTO {
  id: string;
  monitor_id: string;
  reason?: string;
  created_by?: string;
  starts_at: string;
  ends_at: string;
  created_at: string;
}

export function adaptCortexMonitor(dto: CortexMonitorDTO): AlertMonitor {
  return {
    id: dto.id,
    name: dto.name,
    description: dto.description ?? "",
    query: dto.query,
    operator: (dto.operator as MonitorOperator) || ">",
    threshold: dto.threshold,
    recoveryThreshold: dto.recovery_threshold ?? null,
    window: (dto.window as MonitorWindow) || "5m",
    intervalSeconds: dto.interval_seconds ?? 60,
    severity: (dto.severity as MonitorSeverity) || "warning",
    enabled: dto.enabled,
    icon: (dto.icon as MonitorIconKey) || "bell",
    channelIds: dto.channel_ids ?? [],
    state: (dto.state as MonitorState) || "pending",
    lastValue: dto.last_value ?? null,
    lastEvaluatedAt: dto.last_evaluated_at ?? null,
    lastTransitionAt: dto.last_transition_at ?? null,
    lastError: dto.last_error,
    incidentId: dto.incident_id,
    silencedUntil: dto.silenced_until ?? null,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

function serializeMonitorInput(input: AlertMonitorInput): Record<string, unknown> {
  return {
    name: input.name,
    description: input.description,
    query: input.query,
    operator: input.operator,
    threshold: input.threshold,
    recovery_threshold:
      typeof input.recoveryThreshold === "number" && Number.isFinite(input.recoveryThreshold)
        ? input.recoveryThreshold
        : null,
    window: input.window,
    interval_seconds: input.intervalSeconds ?? 60,
    severity: input.severity,
    enabled: input.enabled,
    icon: input.icon ?? "bell",
    channel_ids: input.channelIds ?? [],
  };
}

export function adaptCortexChannel(dto: CortexChannelDTO): NotificationChannel {
  return {
    id: dto.id,
    name: dto.name,
    type: (dto.type as NotificationChannelType) || "webhook",
    enabled: dto.enabled,
    config: dto.config ?? {},
    secretKeys: dto.secret_keys ?? [],
    hasSecret: Boolean(dto.has_secret),
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

export function adaptCortexEvaluation(dto: CortexEvaluationDTO): AlertEvaluationRecord {
  return {
    id: dto.id,
    monitorId: dto.monitor_id,
    monitorName: dto.monitor_name,
    severity: (dto.severity as MonitorSeverity) || "warning",
    state: (dto.state as MonitorState) || "ok",
    previousState: (dto.previous_state as MonitorState) || "pending",
    transitioned: Boolean(dto.transitioned),
    value: dto.value ?? null,
    threshold: dto.threshold,
    durationMs: dto.duration_ms ?? 0,
    error: dto.error,
    incidentId: dto.incident_id,
    silenced: Boolean(dto.silenced),
    evaluatedAt: dto.evaluated_at,
  };
}

export function adaptCortexDelivery(dto: CortexDeliveryDTO): NotificationDeliveryRecord {
  return {
    id: dto.id,
    monitorId: dto.monitor_id,
    evaluationId: dto.evaluation_id,
    channelId: dto.channel_id,
    channelName: dto.channel_name,
    channelType: (dto.channel_type as NotificationChannelType) || "webhook",
    eventType: dto.event_type,
    status: dto.status,
    attempts: dto.attempts,
    httpStatus: dto.http_status,
    error: dto.error,
    deliveredAt: dto.delivered_at,
  };
}

export function adaptCortexSilence(dto: CortexSilenceDTO): AlertSilenceRecord {
  return {
    id: dto.id,
    monitorId: dto.monitor_id,
    reason: dto.reason,
    createdBy: dto.created_by,
    startsAt: dto.starts_at,
    endsAt: dto.ends_at,
    createdAt: dto.created_at,
  };
}

export async function listCortexMonitors(): Promise<AlertMonitor[]> {
  const res = await fetchCortexJSON<{ monitors: CortexMonitorDTO[] | null }>("/alerts/monitors");
  return (res.monitors ?? []).map(adaptCortexMonitor);
}

export async function createCortexMonitor(input: AlertMonitorInput): Promise<AlertMonitor> {
  const dto = await postCortexJSON<CortexMonitorDTO>("/alerts/monitors", serializeMonitorInput(input));
  return adaptCortexMonitor(dto);
}

export async function updateCortexMonitor(id: string, input: AlertMonitorInput): Promise<AlertMonitor> {
  const dto = await putCortexJSON<CortexMonitorDTO>(
    `/alerts/monitors/${encodeURIComponent(id)}`,
    serializeMonitorInput(input),
  );
  return adaptCortexMonitor(dto);
}

export async function deleteCortexMonitor(id: string): Promise<void> {
  await deleteCortexJSON(`/alerts/monitors/${encodeURIComponent(id)}`);
}

export async function testCortexMonitor(
  id: string,
  record = false,
): Promise<{ monitor: AlertMonitor; evaluation: AlertEvaluationRecord }> {
  const res = await postCortexJSON<{ monitor: CortexMonitorDTO; evaluation: CortexEvaluationDTO }>(
    `/alerts/monitors/${encodeURIComponent(id)}/test${record ? "?record=true" : ""}`,
    {},
  );
  return {
    monitor: adaptCortexMonitor(res.monitor),
    evaluation: adaptCortexEvaluation(res.evaluation),
  };
}

export async function silenceCortexMonitor(
  id: string,
  durationMinutes: number,
  reason?: string,
): Promise<{ monitor: AlertMonitor; silence: AlertSilenceRecord }> {
  const res = await postCortexJSON<{ monitor: CortexMonitorDTO; silence: CortexSilenceDTO }>(
    `/alerts/monitors/${encodeURIComponent(id)}/silence`,
    { duration_minutes: durationMinutes, reason: reason ?? "" },
  );
  return {
    monitor: adaptCortexMonitor(res.monitor),
    silence: adaptCortexSilence(res.silence),
  };
}

export async function unsilenceCortexMonitor(id: string): Promise<AlertMonitor> {
  const res = await deleteCortexJSON<{ monitor: CortexMonitorDTO }>(
    `/alerts/monitors/${encodeURIComponent(id)}/silence`,
  );
  return adaptCortexMonitor(res.monitor);
}

export async function getCortexMonitorHistory(
  id: string,
  limit = 50,
): Promise<{
  evaluations: AlertEvaluationRecord[];
  deliveries: NotificationDeliveryRecord[];
  silences: AlertSilenceRecord[];
}> {
  const res = await fetchCortexJSON<{
    evaluations: CortexEvaluationDTO[] | null;
    deliveries: CortexDeliveryDTO[] | null;
    silences: CortexSilenceDTO[] | null;
  }>(`/alerts/monitors/${encodeURIComponent(id)}/history?limit=${limit}`);
  return {
    evaluations: (res.evaluations ?? []).map(adaptCortexEvaluation),
    deliveries: (res.deliveries ?? []).map(adaptCortexDelivery),
    silences: (res.silences ?? []).map(adaptCortexSilence),
  };
}

export async function listCortexAlertHistory(limit = 100): Promise<AlertEvaluationRecord[]> {
  const res = await fetchCortexJSON<{ evaluations: CortexEvaluationDTO[] | null }>(
    `/alerts/history?limit=${limit}&transitions=true`,
  );
  return (res.evaluations ?? []).map(adaptCortexEvaluation);
}

export async function listCortexChannels(): Promise<NotificationChannel[]> {
  const res = await fetchCortexJSON<{ channels: CortexChannelDTO[] | null }>("/alerts/channels");
  return (res.channels ?? []).map(adaptCortexChannel);
}

export async function createCortexChannel(input: NotificationChannelInput): Promise<NotificationChannel> {
  const dto = await postCortexJSON<CortexChannelDTO>("/alerts/channels", input);
  return adaptCortexChannel(dto);
}

export async function updateCortexChannel(
  id: string,
  input: NotificationChannelInput,
): Promise<NotificationChannel> {
  const dto = await putCortexJSON<CortexChannelDTO>(
    `/alerts/channels/${encodeURIComponent(id)}`,
    input,
  );
  return adaptCortexChannel(dto);
}

export async function deleteCortexChannel(id: string): Promise<void> {
  await deleteCortexJSON(`/alerts/channels/${encodeURIComponent(id)}`);
}

export async function testCortexChannel(id: string): Promise<NotificationDeliveryRecord> {
  const res = await postCortexJSON<{ delivery: CortexDeliveryDTO }>(
    `/alerts/channels/${encodeURIComponent(id)}/test`,
    {},
  );
  return adaptCortexDelivery(res.delivery);
}

export interface CortexAlertWSMessage {
  event?: string;
  monitor?: AlertMonitor;
  monitorId?: string;
  evaluation?: AlertEvaluationRecord;
}

/**
 * Connects to Cortex /ws and subscribes to live alert_update events.
 * Returns a cleanup function that closes the socket.
 */
export function subscribeCortexAlerts(
  onUpdate: (msg: CortexAlertWSMessage) => void,
): () => void {
  if (typeof WebSocket === "undefined") {
    return () => {};
  }
  const base = getCortexUrl().replace(/\/+$/, "");
  const wsBase = base.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
  const apiKey = getCortexApiKey();
  const wsUrl = apiKey
    ? `${wsBase}/ws?api_key=${encodeURIComponent(apiKey)}`
    : `${wsBase}/ws`;

  let ws: WebSocket | null = null;
  try {
    ws = new WebSocket(wsUrl);
  } catch {
    return () => {};
  }

  ws.onopen = () => {
    try {
      ws?.send(JSON.stringify({ action: "subscribe_alerts" }));
    } catch {
      // ignore send errors on closing socket
    }
  };

  ws.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(String(evt.data)) as {
        type?: string;
        data?: {
          event?: string;
          monitor?: CortexMonitorDTO;
          monitor_id?: string;
          evaluation?: CortexEvaluationDTO;
        };
      };
      if (parsed.type === "alert_update" && parsed.data) {
        onUpdate({
          event: parsed.data.event,
          monitor: parsed.data.monitor ? adaptCortexMonitor(parsed.data.monitor) : undefined,
          monitorId: parsed.data.monitor_id,
          evaluation: parsed.data.evaluation
            ? adaptCortexEvaluation(parsed.data.evaluation)
            : undefined,
        });
      }
    } catch {
      // ignore malformed frames
    }
  };

  return () => {
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}
