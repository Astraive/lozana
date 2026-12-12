import { fetchCortexJSON, postCortexJSON } from "./client";
import type {
  CortexIncidentContextDTO,
  CortexGraphViewDTO,
  CortexReconstruction,
  IncidentGraph,
  IncidentFeedback,
  RemediationFeedback,
  ServiceGraph,
} from "@/types/cortex";

function numericAttribute(
  attributes: Record<string, unknown> | null,
  key: string,
  fallback = 0
): number {
  const value = attributes?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function adaptServiceGraph(response: CortexGraphViewDTO): ServiceGraph {
  const nodes = response.nodes.map((node) => {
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
    edges: response.edges.map((edge) => ({
      source: edge.from_node_id,
      target: edge.to_node_id,
      call_rate: numericAttribute(edge.attributes, "call_rate"),
      error_rate: numericAttribute(edge.attributes, "error_rate"),
      p95_latency_ms: numericAttribute(edge.attributes, "p95_latency_ms"),
    })),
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
  return fetchCortexJSON<IncidentGraph>(
    `/graph/incident/${encodeURIComponent(incidentId)}?depth=${depth}`,
    signal ? { signal } : undefined
  );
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
  return fetchCortexJSON<{ incidents: CortexReconstruction[] }>(
    `/incidents?limit=${limit}`,
    signal ? { signal } : undefined
  );
}
