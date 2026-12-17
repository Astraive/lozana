import { fetchCortexJSON, postCortexJSON } from "./client";
import type {
  CortexIncidentContextDTO,
  CortexIncidentDTO,
  CortexIncidentsListDTO,
  CortexIncidentsListResponse,
  CortexIncidentSummary,
  CortexGraphViewDTO,
  CortexReconstruction,
  IncidentGraph,
  IncidentGraphEdge,
  IncidentGraphNode,
  IncidentFeedback,
  IncidentSeverity,
  IncidentStatus,
  RemediationFeedback,
  ServiceGraph,
} from "@/types/cortex";

const VALID_SEVERITIES = new Set<IncidentSeverity>(["low", "medium", "high", "critical", "unknown"]);
const VALID_STATUSES = new Set<IncidentStatus>(["active", "resolved", "unknown"]);

function normalizeSeverity(value: string | undefined): IncidentSeverity {
  const normalized = value?.trim().toLowerCase() as IncidentSeverity | undefined;
  return normalized && VALID_SEVERITIES.has(normalized) ? normalized : "unknown";
}

function normalizeStatus(value: string | undefined): IncidentStatus | undefined {
  const normalized = value?.trim().toLowerCase() as IncidentStatus | undefined;
  return normalized && VALID_STATUSES.has(normalized) ? normalized : undefined;
}

function numericAttribute(
  attributes: Record<string, unknown> | null | undefined,
  key: string,
  fallback = 0
): number {
  const value = attributes?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringAttribute(
  attributes: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  const value = attributes?.[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function adaptIncidentNodeType(rawType: string | undefined): IncidentGraphNode["type"] {
  switch (rawType?.trim().toLowerCase()) {
    case "metric":
    case "metric_anomaly":
      return "metric_anomaly";
    case "deployment":
    case "state_change":
      return "state_change";
    case "checkpoint_delay":
      return "checkpoint_delay";
    default:
      return "event";
  }
}

function adaptIncidentEdgeRelation(rawType: string | undefined): IncidentGraphEdge["relation"] {
  switch (rawType?.trim().toLowerCase()) {
    case "caused":
    case "caused_probably":
    case "inferred_causality":
      return "caused";
    case "preceded":
    case "deployed_before":
    case "deployment_adjacent":
    case "remediation_sequence":
      return "preceded";
    case "triggered":
    case "metric_spiked_after":
    case "log_error_after":
    case "remediated_by":
      return "triggered";
    default:
      return "correlated";
  }
}

export function adaptServiceGraph(response: CortexGraphViewDTO): ServiceGraph {
  const nodes = (response.nodes ?? []).map((node) => {
    const attributes = node.attributes;
    const health = attributes?.health;
    const validHealth = ["healthy", "degraded", "failing", "unknown"].includes(String(health));

    return {
      id: node.id,
      name: node.label || node.id,
      version: typeof attributes?.version === "string" ? attributes.version : undefined,
      health: validHealth ? health as ServiceGraph["nodes"][number]["health"] : "unknown",
      request_rate: numericAttribute(attributes, "request_rate"),
      error_rate: numericAttribute(attributes, "error_rate"),
      p95_latency_ms: numericAttribute(attributes, "p95_latency_ms"),
      event_count: numericAttribute(attributes, "event_count"),
    };
  });

  return {
    nodes,
    edges: (response.edges ?? []).map((edge) => ({
      source: edge.from_node_id,
      target: edge.to_node_id,
      call_rate: numericAttribute(edge.attributes, "call_rate"),
      error_rate: numericAttribute(edge.attributes, "error_rate"),
      p95_latency_ms: numericAttribute(edge.attributes, "p95_latency_ms"),
    })),
  };
}

export function adaptIncidentGraph(
  incidentId: string,
  response: CortexGraphViewDTO
): IncidentGraph {
  const nodes: IncidentGraphNode[] = (response.nodes ?? []).map((node) => {
    const attributes = node.attributes;
    const service =
      stringAttribute(attributes, "service") ??
      stringAttribute(attributes, "service_name") ??
      (node.type === "service" ? node.label || node.id : "unknown");
    const isCulprit =
      attributes?.is_culprit === true ||
      attributes?.is_root_cause === true ||
      attributes?.culprit === true;

    return {
      id: node.id,
      label: node.label || node.id,
      service,
      type: adaptIncidentNodeType(stringAttribute(attributes, "node_type") ?? node.type),
      timestamp: stringAttribute(attributes, "timestamp") ?? node.created_at ?? "",
      level: stringAttribute(attributes, "level"),
      is_culprit: isCulprit,
      event_id: stringAttribute(attributes, "event_id"),
    };
  });

  const edges: IncidentGraphEdge[] = (response.edges ?? []).map((edge) => ({
    source: edge.from_node_id,
    target: edge.to_node_id,
    relation: adaptIncidentEdgeRelation(edge.type),
    confidence: typeof edge.weight === "number" && Number.isFinite(edge.weight) ? edge.weight : 0,
  }));

  return {
    incident_id: incidentId,
    nodes,
    edges,
  };
}

export function adaptIncidentSummary(dto: CortexIncidentDTO): CortexIncidentSummary {
  return {
    id: dto.id,
    timestamp: dto.timestamp,
    signature_id: dto.signature_id || undefined,
    status: normalizeStatus(dto.status) ?? "unknown",
    severity: normalizeSeverity(dto.severity),
    primary_service: dto.primary_service || dto.affected_services?.[0] || "unknown-service",
    affected_services: dto.affected_services ?? [],
    created_at: dto.created_at,
    resolved_at: dto.resolved_at ?? undefined,
  };
}

export function adaptReconstruction(response: CortexIncidentContextDTO): CortexReconstruction {
  const causalChain = response.causal_chain ?? [];
  const explanation = response.explain_report?.narrative || response.explain;
  const rootCause = causalChain[0];
  const incidentId = response.incident_id;
  const explainReport = response.explain_report
    ? {
        narrative: response.explain_report.narrative || explanation,
        confidence_breakdown: {
          causal_chain_strength: response.explain_report.confidence_breakdown?.causal_chain_strength ?? 0,
          symptom_coverage: response.explain_report.confidence_breakdown?.symptom_coverage ?? 0,
          historical_match: response.explain_report.confidence_breakdown?.historical_match ?? 0,
          remediation_confidence: response.explain_report.confidence_breakdown?.remediation_confidence ?? 0,
        },
        key_findings: response.explain_report.key_findings ?? [],
        data_gaps: response.explain_report.data_gaps ?? [],
        alternative_hypotheses: response.explain_report.alternative_hypotheses ?? [],
      }
    : undefined;

  return {
    incident_id: incidentId,
    title: `Incident ${incidentId}`,
    confidence: response.confidence,
    summary: explanation,
    root_cause_service: rootCause?.service || response.related_services?.[0] || "Unknown service",
    root_cause_summary: rootCause?.description || explanation,
    started_at: response.timestamp,
    resolved_at: response.resolved_at ?? undefined,
    severity: normalizeSeverity(response.severity),
    status: normalizeStatus(response.status),
    partial: Boolean(response.partial),
    warnings: response.warnings ?? [],
    explain_report: explainReport,
    causal_chain: causalChain.map((step, index) => ({
      id: step.event_id || `${incidentId}-${index}`,
      service: step.service,
      timestamp: step.timestamp,
      description: step.description || step.kind,
      event_id: step.event_id || undefined,
      is_root_cause: index === 0,
      confidence: step.signal_density,
      metrics: step.attributes ?? undefined,
    })),
    symptoms: (response.symptoms ?? []).map((symptom) =>
      symptom.description ||
      [symptom.type, symptom.service].filter(Boolean).join(" — ")
    ),
    affected_services: response.related_services ?? [],
    similar_incidents: (response.similar_incidents ?? []).map((incident) => ({
      id: incident.incident_id,
      title: incident.shape || `Incident ${incident.incident_id}`,
      resolved_at: incident.timestamp,
      similarity: incident.similarity,
      resolution_summary: incident.resolution,
    })),
    remediations: (response.suggested_actions ?? []).map((action, index) => ({
      id: `${incidentId}-action-${index}`,
      action: action.action,
      description: action.description,
      urgency: action.priority <= 1 ? "immediate" : action.priority <= 3 ? "recommended" : "optional",
      automated_supported: false,
    })),
    timeline: [],
  };
}

export async function reconstructIncident(
  incidentId: string,
  mode: "fast" | "deep" = "fast",
  signal?: AbortSignal
): Promise<CortexReconstruction> {
  const response = await postCortexJSON<CortexIncidentContextDTO>(
    "/reconstruct",
    {
      incident_id: incidentId,
      mode,
    },
    signal ? { signal } : undefined
  );
  return adaptReconstruction(response);
}

export async function getServiceGraph(
  service: string,
  depth = 2,
  signal?: AbortSignal
): Promise<ServiceGraph> {
  const response = await fetchCortexJSON<CortexGraphViewDTO>(
    `/graph/service/${encodeURIComponent(service)}?depth=${depth}`,
    signal ? { signal } : undefined
  );
  return adaptServiceGraph(response);
}

export async function getIncidentGraph(
  incidentId: string,
  depth = 2,
  signal?: AbortSignal
): Promise<IncidentGraph> {
  const response = await fetchCortexJSON<CortexGraphViewDTO>(
    `/graph/incident/${encodeURIComponent(incidentId)}?depth=${depth}`,
    signal ? { signal } : undefined
  );
  return adaptIncidentGraph(incidentId, response);
}

export async function submitRemediationFeedback(
  feedback: RemediationFeedback,
  signal?: AbortSignal
): Promise<{ success: boolean }> {
  return postCortexJSON<{ success: boolean }>(
    "/feedback/remediation",
    feedback,
    signal ? { signal } : undefined
  );
}

export async function submitIncidentFeedback(
  feedback: IncidentFeedback,
  signal?: AbortSignal
): Promise<{ success: boolean }> {
  return postCortexJSON<{ success: boolean }>(
    "/feedback/incident",
    feedback,
    signal ? { signal } : undefined
  );
}

export interface ListIncidentsOptions {
  limit?: number;
  offset?: number;
  status?: string;
  severity?: string;
}

export async function getIncidentsList(
  limitOrOptions: number | ListIncidentsOptions = 20,
  signal?: AbortSignal
): Promise<CortexIncidentsListResponse> {
  const opts: ListIncidentsOptions =
    typeof limitOrOptions === "number" ? { limit: limitOrOptions } : limitOrOptions;
  const params = new URLSearchParams();
  params.set("limit", String(opts.limit ?? 20));
  params.set("offset", String(opts.offset ?? 0));
  if (opts.status) params.set("status", opts.status);
  if (opts.severity) params.set("severity", opts.severity);

  const response = await fetchCortexJSON<CortexIncidentsListDTO>(
    `/incidents?${params.toString()}`,
    signal ? { signal } : undefined
  );
  const incidents = (response.incidents ?? []).map(adaptIncidentSummary);
  return {
    incidents,
    total: typeof response.total === "number" ? response.total : incidents.length,
  };
}
