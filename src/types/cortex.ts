export interface CortexConfidenceBreakdown {
  causal_chain_strength: number;
  symptom_coverage: number;
  historical_match: number;
  remediation_confidence: number;
}

export interface CortexExplainReport {
  narrative: string;
  confidence_breakdown: CortexConfidenceBreakdown;
  key_findings: string[];
  data_gaps: string[];
  alternative_hypotheses: string[];
}

export type IncidentSeverity = "low" | "medium" | "high" | "critical" | "unknown";
export type IncidentStatus = "active" | "resolved" | "unknown";

export interface CortexIncidentSummary {
  id: string;
  timestamp: string;
  signature_id?: string;
  status: IncidentStatus;
  severity: IncidentSeverity;
  primary_service: string;
  affected_services: string[];
  created_at: string;
  resolved_at?: string;
}

export interface CortexIncidentsListResponse {
  incidents: CortexIncidentSummary[];
  total: number;
}

export interface CortexReconstruction {
  incident_id: string;
  title: string;
  confidence: number;
  summary: string;
  root_cause_service: string;
  root_cause_summary: string;
  started_at: string;
  resolved_at?: string;
  severity: IncidentSeverity;
  status?: IncidentStatus;
  partial?: boolean;
  warnings?: string[];
  explain_report?: CortexExplainReport;
  causal_chain: CausalChainStep[];
  symptoms: string[];
  affected_services: string[];
  similar_incidents: SimilarIncident[];
  remediations: RemediationSuggestion[];
  timeline: TimelineEvent[];
}

export interface CausalChainStep {
  id: string;
  service: string;
  timestamp: string;
  description: string;
  event_id?: string;
  is_root_cause?: boolean;
  confidence?: number;
  metrics?: Record<string, unknown>;
}

export interface SimilarIncident {
  id: string;
  title: string;
  resolved_at: string;
  similarity: number;
  resolution_summary: string;
}

export interface RemediationSuggestion {
  id: string;
  action: string;
  description: string;
  command?: string;
  urgency: "immediate" | "recommended" | "optional";
  automated_supported: boolean;
  feedback?: "helpful" | "unhelpful";
}

export interface TimelineEvent {
  timestamp: string;
  service: string;
  event: string;
  level: "debug" | "info" | "notice" | "warn" | "error" | "fatal";
  message?: string;
  event_id?: string;
}

export interface ServiceGraph {
  nodes: ServiceNode[];
  edges: ServiceEdge[];
}

export interface ServiceNode {
  id: string;
  name: string;
  version?: string;
  health: "healthy" | "degraded" | "failing" | "unknown";
  request_rate: number;
  error_rate: number;
  p95_latency_ms: number;
  event_count: number;
}

export interface ServiceEdge {
  source: string;
  target: string;
  call_rate: number;
  error_rate: number;
  p95_latency_ms: number;
}

export interface IncidentGraph {
  incident_id: string;
  nodes: IncidentGraphNode[];
  edges: IncidentGraphEdge[];
}

export interface IncidentGraphNode {
  id: string;
  label: string;
  service: string;
  type: "event" | "metric_anomaly" | "state_change" | "checkpoint_delay";
  timestamp: string;
  level?: string;
  is_culprit?: boolean;
  event_id?: string;
}

export interface IncidentGraphEdge {
  source: string;
  target: string;
  relation: "caused" | "preceded" | "triggered" | "correlated";
  confidence: number;
}

export interface RemediationFeedback {
  remediation_id: string;
  incident_id: string;
  vote: "helpful" | "unhelpful";
  comment?: string;
}

export interface IncidentFeedback {
  incident_id: string;
  accurate: boolean;
  actual_root_cause?: string;
  notes?: string;
}

export type SchemaFieldType = "string" | "number" | "boolean" | "timestamp" | "object" | "array";

export interface SchemaField {
  name: string;
  type?: SchemaFieldType;
  description?: string;
  source?: "canonical" | "physical";
}

export interface SchemaRegistryEntry {
  schema_version: string;
  event_version: string;
  required_fields: string[];
}

export interface CollectorSchema {
  mode: string;
  schema_version: string;
  event_version: string;
  registry: SchemaRegistryEntry[];
  quarantine_path?: string;
  fields: SchemaField[];
  custom_attributes: string[];
}

/** JSON response DTOs emitted by Astraive/loza/cortex. */
export interface CortexGraphNodeDTO {
  id: string;
  type: string;
  label: string;
  attributes: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface CortexGraphEdgeDTO {
  id: string;
  from_node_id: string;
  to_node_id: string;
  type: string;
  weight: number;
  attributes: Record<string, unknown> | null;
  created_at: string;
}

export interface CortexGraphViewDTO {
  nodes: CortexGraphNodeDTO[] | null;
  edges: CortexGraphEdgeDTO[] | null;
}

export interface CortexCausalEventDTO {
  event_id: string;
  timestamp: string;
  kind: string;
  service: string;
  description: string;
  attributes: Record<string, unknown> | null;
  causal_edge: string;
  signal_density: number;
}

export interface CortexSimilarIncidentDTO {
  incident_id: string;
  timestamp: string;
  similarity: number;
  shape: string;
  resolution: string;
  resolution_time_seconds: number;
  success_rate: number;
}

export interface CortexSymptomDTO {
  type: string;
  service: string;
  metric?: string;
  threshold?: number;
  observed?: number;
  description: string;
}

export interface CortexRemediationActionDTO {
  action: string;
  description: string;
  success_rate: number;
  avg_time_to_resolve_seconds: number;
  priority: number;
}

export interface CortexIncidentDTO {
  id: string;
  timestamp: string;
  signature_id?: string;
  status: string;
  severity: string;
  primary_service: string;
  affected_services: string[] | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface CortexIncidentsListDTO {
  incidents: CortexIncidentDTO[] | null;
  total?: number;
}

export interface CortexIncidentContextDTO {
  incident_id: string;
  timestamp: string;
  severity?: string;
  status?: string;
  resolved_at?: string | null;
  causal_chain: CortexCausalEventDTO[] | null;
  related_services: string[] | null;
  similar_incidents: CortexSimilarIncidentDTO[] | null;
  symptoms: CortexSymptomDTO[] | null;
  suggested_actions: CortexRemediationActionDTO[] | null;
  partial?: boolean;
  warnings?: string[];
  confidence: number;
  explain: string;
  explain_report?: CortexExplainReport | null;
}
