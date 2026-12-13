import type { LozaEvent, LozaError, Checkpoint, ProcessStep } from "@/types/event";
import { getServiceName, normalizeLozaEvent } from "@/lib/events/normalize";

export interface TraceSpan {
  id: string;
  span_id: string;
  parent_span_id?: string;
  trace_id: string;
  name: string;
  service: string;
  level: string;
  kind: string;
  outcome: string;
  timestamp: string;
  duration_ms: number;
  start_offset_ms: number;
  depth: number;
  children: TraceSpan[];
  checkpoints: Checkpoint[];
  processes?: ProcessStep[];
  /** @deprecated Alias for `processes` retained for backward compatibility. */
  process: ProcessStep[];
  attrs?: Record<string, unknown>;
  status_code?: number;
  route?: string;
  method?: string;
  error?: LozaError;
  error_type?: string;
  error_message?: string;
  error_stack?: string;
  is_critical_path?: boolean;
  service_color?: string;
  rawEvent?: LozaEvent | Record<string, unknown>;
}

export interface ServiceSummary {
  service: string;
  span_count: number;
  duration_ms: number;
  color: string;
}

export interface TraceTree {
  trace_id: string;
  root_spans: TraceSpan[];
  all_spans: TraceSpan[];
  total_duration_ms: number;
  span_count: number;
  service_count: number;
  error_count: number;
  services: ServiceSummary[];
  critical_path_ids: string[];
}

const SERVICE_PALETTE = [
  "#3b82f6", // blue
  "#10b981", // emerald
  "#8b5cf6", // purple
  "#f59e0b", // amber
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#f97316", // orange
  "#6366f1", // indigo
  "#14b8a6", // teal
  "#84cc16", // lime
];

export function getServiceColor(serviceName: string, serviceList: string[]): string {
  const index = serviceList.indexOf(serviceName);
  if (index >= 0) {
    return SERVICE_PALETTE[index % SERVICE_PALETTE.length];
  }
  let hash = 0;
  for (let i = 0; i < serviceName.length; i++) {
    hash = (hash << 5) - hash + serviceName.charCodeAt(i);
  }
  return SERVICE_PALETTE[Math.abs(hash) % SERVICE_PALETTE.length];
}

function syntheticSpanKey(event: LozaEvent | Record<string, unknown>, traceId: string): string {
  const normalized = normalizeLozaEvent(event);
  return [
    traceId,
    normalized.timestamp,
    getServiceName(normalized.service),
    normalized.event,
    normalized.kind,
    normalized.parent_span_id,
    normalized.route,
    normalized.method,
    normalized.level,
    normalized.outcome,
    normalized.duration_ms,
  ]
    .map((value) => String(value ?? ""))
    .join("\u001f");
}

function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function getTimestampMs(event: LozaEvent | Record<string, unknown>): number | null {
  const timestampMs = Date.parse(String(event.timestamp || ""));
  return Number.isFinite(timestampMs) ? timestampMs : null;
}

export function buildTraceTree(events: (LozaEvent | Record<string, unknown>)[]): TraceTree {
  if (!events || events.length === 0) {
    return {
      trace_id: "",
      root_spans: [],
      all_spans: [],
      total_duration_ms: 0,
      span_count: 0,
      service_count: 0,
      error_count: 0,
      services: [],
      critical_path_ids: [],
    };
  }

  const traceId = String(events[0].trace_id || "");

  // Pre-parse timestamps once before sorting valid timestamps chronologically,
  // keeping invalid timestamps at the end.
  const parsedEvents = events.map((event) => ({
    event,
    timestampMs: getTimestampMs(event),
  }));

  parsedEvents.sort((a, b) => {
    if (a.timestampMs === null) return b.timestampMs === null ? 0 : 1;
    if (b.timestampMs === null) return -1;
    return a.timestampMs - b.timestampMs;
  });

  let baseTimestampMs = 0;
  for (const { timestampMs } of parsedEvents) {
    if (timestampMs !== null) {
      baseTimestampMs = timestampMs;
      break;
    }
  }

  // Collect distinct services and precompute O(1) color lookups
  const distinctServices = Array.from(
    new Set(parsedEvents.map(({ event: e }) => getServiceName(e.service, "unknown")).filter(Boolean))
  );
  const serviceColorMap = new Map<string, string>(
    distinctServices.map((svc, index) => [
      svc,
      SERVICE_PALETTE[index % SERVICE_PALETTE.length],
    ])
  );

  let errorCount = 0;
  const spanMap = new Map<string, TraceSpan>();
  const flatSpans: TraceSpan[] = [];
  const suppliedSpanIds = new Set(
    parsedEvents
      .map(({ event }) => String(event.span_id || event.event_id || ""))
      .filter(Boolean)
  );
  const spanIdOccurrences = new Map<string, number>();
  const syntheticIdOccurrences = new Map<string, number>();
  const usedSpanIds = new Set<string>();

  for (const { event: evt, timestampMs: eventTimestampMs } of parsedEvents) {
    const isSynthetic = !evt.span_id && !evt.event_id;
    let spanId = String(evt.span_id || evt.event_id || "");
    if (isSynthetic) {
      const baseId = `synthetic_${stableHash(syntheticSpanKey(evt, traceId))}`;
      const occurrence = syntheticIdOccurrences.get(baseId) ?? 0;
      syntheticIdOccurrences.set(baseId, occurrence + 1);
      spanId = occurrence === 0 ? baseId : `${baseId}_${occurrence}`;
    }

    const baseSpanId = spanId;
    let occurrence = isSynthetic ? 0 : spanIdOccurrences.get(baseSpanId) ?? 0;
    if (occurrence > 0) {
      spanId = `${baseSpanId}_${occurrence}`;
    }
    while (
      usedSpanIds.has(spanId) ||
      (suppliedSpanIds.has(spanId) && (isSynthetic || spanId !== baseSpanId))
    ) {
      occurrence++;
      spanId = `${baseSpanId}_${occurrence}`;
    }
    if (!isSynthetic) {
      spanIdOccurrences.set(baseSpanId, occurrence + 1);
    }
    usedSpanIds.add(spanId);
    const normalized = normalizeLozaEvent(evt);
    const parentSpanId = normalized.parent_span_id ? String(normalized.parent_span_id) : undefined;
    const service = getServiceName(normalized.service, "unknown");
    const level = String(normalized.level || "info").toLowerCase();
    const timestampStr = String(normalized.timestamp || "");
    const startOffsetMs = Math.max(
      0,
      (eventTimestampMs ?? baseTimestampMs) - baseTimestampMs
    );
    const durationMs = Math.max(
      1,
      typeof normalized.duration_ms === "number" ? normalized.duration_ms : 10
    );


    if (level === "error" || level === "fatal") {
      errorCount++;
    }

    const processes = Array.isArray(normalized.processes) ? normalized.processes : [];
    const spanError = normalized.error;
    const statusCode = normalized.status_code ?? normalized.http?.status_code;
    const route = normalized.route ?? normalized.http?.route;
    const method = normalized.method ?? normalized.http?.method;

    const span: TraceSpan = {
      id: spanId,
      span_id: spanId,
      parent_span_id: parentSpanId,
      trace_id: traceId,
      name: String(normalized.event || route || method || "span"),
      service,
      level,
      kind: String(normalized.kind || "event"),
      outcome: String(normalized.outcome || "success"),
      timestamp: timestampStr,
      duration_ms: durationMs,
      start_offset_ms: startOffsetMs,
      depth: 0,
      children: [],
      checkpoints: Array.isArray(normalized.checkpoints) ? normalized.checkpoints : [],
      processes,
      process: processes,
      attrs: normalized.attrs && typeof normalized.attrs === "object" ? normalized.attrs : undefined,
      status_code: typeof statusCode === "number" ? statusCode : undefined,
      route: route ? String(route) : undefined,
      method: method ? String(method) : undefined,
      error: spanError,
      error_type: spanError?.type,
      error_message: spanError?.message,
      error_stack: spanError?.stack,
      service_color: serviceColorMap.get(service) ?? getServiceColor(service, distinctServices),
      rawEvent: evt,
    };

    // Parent references to duplicate supplied IDs resolve to the first span.
    // Explicit IDs take precedence over generated synthetic identities.
    if (!isSynthetic || !suppliedSpanIds.has(baseSpanId)) {
      if (!spanMap.has(baseSpanId)) {
        spanMap.set(baseSpanId, span);
      }
    }
    spanMap.set(spanId, span);
    flatSpans.push(span);
  }

  // Build Hierarchy with cycle breaking (Union-Find detects self-parenting and
  // multi-node cycles in O(alpha(N)) time and promotes the cycle-closing span
  // to a root so cyclic spans do not vanish).
  const rootSpans: TraceSpan[] = [];
  const ufParent = new Map<TraceSpan, TraceSpan>();

  function findRoot(span: TraceSpan): TraceSpan {
    let current = span;
    while (ufParent.has(current)) {
      current = ufParent.get(current)!;
    }
    let node = span;
    while (node !== current) {
      const next = ufParent.get(node)!;
      ufParent.set(node, current);
      node = next;
    }
    return current;
  }

  for (const span of flatSpans) {
    if (span.parent_span_id && spanMap.has(span.parent_span_id)) {
      const parent = spanMap.get(span.parent_span_id)!;
      if (parent === span || findRoot(parent) === findRoot(span)) {
        rootSpans.push(span);
      } else {
        parent.children.push(span);
        ufParent.set(span, findRoot(parent));
      }
    } else {
      rootSpans.push(span);
    }
  }

  // When no parent hierarchy is declared every span is a legitimate root. Keep each
  // span as its own root instead of fabricating a hierarchy under flatSpans[0],
  // which would collapse independent spans and assign them incorrect depths.

  // Compute depths recursively with cycle guard
  const depthVisited = new Set<string>();
  function assignDepth(span: TraceSpan, currentDepth: number) {
    if (depthVisited.has(span.id)) return;
    depthVisited.add(span.id);
    span.depth = currentDepth;
    for (const child of span.children) {
      assignDepth(child, currentDepth + 1);
    }
  }

  for (const root of rootSpans) {
    assignDepth(root, 0);
  }

  // Calculate total trace duration
  let maxEndTime = 0;
  for (const s of flatSpans) {
    const endTime = s.start_offset_ms + s.duration_ms;
    if (endTime > maxEndTime) {
      maxEndTime = endTime;
    }
  }
  const totalDurationMs = Math.max(1, maxEndTime);

  // Compute Critical Path with cycle guard
  const criticalPathIds: string[] = [];
  const criticalVisited = new Set<string>();

  function findCriticalPath(span: TraceSpan) {
    if (criticalVisited.has(span.id)) return;
    criticalVisited.add(span.id);
    criticalPathIds.push(span.id);
    span.is_critical_path = true;

    if (span.children.length === 0) return;

    // Find child that completes latest or takes the most duration
    let longestChild: TraceSpan | null = null;
    let maxChildDuration = -1;

    for (const child of span.children) {
      if (!criticalVisited.has(child.id) && child.duration_ms > maxChildDuration) {
        maxChildDuration = child.duration_ms;
        longestChild = child;
      }
    }

    if (longestChild) {
      findCriticalPath(longestChild);
    }
  }

  // Every root span (and its subtree) must be considered. Computing the path
  // from only the first root leaves all other roots and their descendants
  // unmarked when a trace has multiple independent root trees. Walk the critical
  // path for each root so no root's spans are left unexamined.
  for (const root of rootSpans) {
    findCriticalPath(root);
  }

  // Compute Service Summaries
  const serviceDurations: Record<string, { count: number; duration: number }> = {};
  for (const s of flatSpans) {
    if (!serviceDurations[s.service]) {
      serviceDurations[s.service] = { count: 0, duration: 0 };
    }
    serviceDurations[s.service].count++;
    serviceDurations[s.service].duration += s.duration_ms;
  }

  const services: ServiceSummary[] = distinctServices.map((svc) => ({
    service: svc,
    span_count: serviceDurations[svc]?.count || 1,
    duration_ms: serviceDurations[svc]?.duration || 0,
    color: serviceColorMap.get(svc) ?? getServiceColor(svc, distinctServices),
  }));

  return {
    trace_id: traceId,
    root_spans: rootSpans,
    all_spans: flatSpans,
    total_duration_ms: totalDurationMs,
    span_count: flatSpans.length,
    service_count: distinctServices.length,
    error_count: errorCount,
    services,
    critical_path_ids: criticalPathIds,
  };
}
