import { fetchCortexJSON, postCortexJSON } from "./client";
import type {
  CortexIncidentContextDTO,
  CortexIncidentDTO,
  CortexGraphViewDTO,
  CortexReconstruction,
  IncidentGraph,
  IncidentGraphEdge,
  IncidentGraphNode,
  IncidentFeedback,
  RemediationFeedback,
  ServiceGraph,
} from "@/types/cortex";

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

function adaptIncidentNodeType(rawType: string): IncidentGraphNode["type"] {
  switch (rawType) {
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

function adaptIncidentEdgeRelation(rawType: string): IncidentGraphEdge["relation"] {
  switch (rawType) {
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

export function adaptIncidentGraph(
  incidentId: string,
  response: CortexGraphViewDTO
): IncidentGraph {
  const nodes: IncidentGraphNode[] = (response.nodes ?? []).map((node) => {
    const attributes = node.attributes;
    const service =
      stringAttribute(attributes, "service") ??
      (node.type === "service" ? node.label || node.id : "unknown");
    const isCulprit = Boolean(attributes?.is_culprit);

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

export function adaptIncidentSummary(incident: CortexIncidentDTO): CortexReconstruction {
  const affectedServices = incident.affected_services ?? [];
  const primaryService = incident.primary_service || affectedServices[0] || "Unknown service";
  const validSeverities = ["low", "medium", "high", "critical", "unknown"];
  const severity = validSeverities.includes(incident.severity)
    ? (incident.severity as CortexReconstruction["severity"])
    : "unknown";
  const summary = incident.primary_service
    ? `${incident.status || "active"} incident on ${incident.primary_service}`
    : `Incident ${incident.id}`;

  return {
    incident_id: incident.id,
    title: `Incident ${incident.id}`,
    confidence: 0,
    summary,
    root_cause_service: primaryService,
    root_cause_summary: summary,
    started_at: incident.timestamp || incident.created_at,
    resolved_at: incident.resolved_at ?? undefined,
    severity,
    causal_chain: [],
    symptoms: [],
    affected_services: affectedServices,
    similar_incidents: [],
    remediations: [],
    timeline: [],
  };
}

function adaptReconstruction(response: CortexIncidentContextDTO): CortexReconstruction {
  const causalChain = response.causal_chain ?? [];
  const explanation = response.explain_report?.narrative || response.explain;
  const rootCause = causalChain[0];
  const incidentId = response.incident_id;

  return {
    incident_id: incidentId,
    title: `Incident ${incidentId}`,
    confidence: response.confidence,
    summary: explanation,
    root_cause_service: rootCause?.service || response.related_services?.[0] || "Unknown service",
    root_cause_summary: rootCause?.description || explanation,
    started_at: response.timestamp,
    severity: "unknown",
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

export async function getIncidentsList(
  limit = 20,
  signal?: AbortSignal
): Promise<{ incidents: CortexReconstruction[] }> {
  const response = await fetchCortexJSON<{ incidents: CortexIncidentDTO[] | null }>(
    `/incidents?limit=${limit}`,
    signal ? { signal } : undefined
  );
  return {
    incidents: (response.incidents ?? []).map(adaptIncidentSummary),
  };
}
