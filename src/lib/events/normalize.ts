import {
  LOZA_EVENT_KINDS,
  LOZA_EVENT_LEVELS,
  LOZA_EVENT_OUTCOMES,
  LOZA_EVENT_STATES,
  type Checkpoint,
  type LozaDeployment,
  type LozaError,
  type LozaEvent,
  type LozaEventKind,
  type LozaEventLevel,
  type LozaEventOutcome,
  type LozaEventState,
  type LozaGroup,
  type LozaHttp,
  type LozaLink,
  type LozaOrganization,
  type LozaPartialReason,
  type LozaPii,
  type LozaSdk,
  type LozaService,
  type LozaSource,
  type LozaTenant,
  type LozaTimer,
  type LozaUser,
  type LozaWorkspace,
  type ProcessStep,
} from "@/types/event";

const KIND_SET = new Set<string>(LOZA_EVENT_KINDS);
const LEVEL_SET = new Set<string>(LOZA_EVENT_LEVELS);
const OUTCOME_SET = new Set<string>(LOZA_EVENT_OUTCOMES);
const STATE_SET = new Set<string>(LOZA_EVENT_STATES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  return undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Extract the display service name from either a string or canonical service object. */
export function getServiceName(service: unknown, fallback = ""): string {
  if (typeof service === "string") {
    return service || fallback;
  }
  if (isRecord(service)) {
    const name = asNonEmptyString(service.name);
    if (name) return name;
  }
  return fallback;
}

/** Extract canonical error details from either nested `error` or legacy flat/dotted fields. */
export function getEventError(raw: LozaEvent | Record<string, unknown>): LozaError | undefined {
  const record = raw as Record<string, unknown>;
  const nested = isRecord(record.error) ? (record.error as LozaError) : undefined;

  const type =
    asNonEmptyString(nested?.type) ??
    asNonEmptyString(record["error.type"]) ??
    asNonEmptyString(record.error_type);
  const code =
    asNonEmptyString(nested?.code) ??
    asNonEmptyString(record["error.code"]) ??
    asNonEmptyString(record.error_code);
  const message =
    asNonEmptyString(nested?.message) ??
    asNonEmptyString(record["error.message"]) ??
    asNonEmptyString(record.error_message);
  const stack =
    asNonEmptyString(nested?.stack) ??
    asNonEmptyString(record["error.stack"]) ??
    asNonEmptyString(record.error_stack);
  const cause =
    asNonEmptyString(nested?.cause) ??
    asNonEmptyString(record["error.cause"]);
  const retriable =
    typeof nested?.retriable === "boolean"
      ? nested.retriable
      : typeof record["error.retriable"] === "boolean"
      ? (record["error.retriable"] as boolean)
      : undefined;

  if (!nested && !type && !code && !message && !stack && !cause && retriable === undefined) {
    return undefined;
  }

  const merged: LozaError = {
    ...(nested ?? {}),
  };
  if (type !== undefined) merged.type = type;
  if (code !== undefined) merged.code = code;
  if (message !== undefined) merged.message = message;
  if (stack !== undefined) merged.stack = stack;
  if (cause !== undefined) merged.cause = cause;
  if (retriable !== undefined) merged.retriable = retriable;

  return Object.keys(merged).length > 0 ? merged : undefined;
}

function normalizeProcessSteps(raw: unknown): ProcessStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const steps: ProcessStep[] = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!isRecord(item)) continue;
    const durationMs = asFiniteNumber(item.duration_ms) ?? 0;
    const startedAtMs = asFiniteNumber(item.started_at_ms) ?? 0;
    const endedAtMs = asFiniteNumber(item.ended_at_ms) ?? startedAtMs + durationMs;
    const stepNum = asFiniteNumber(item.step) ?? idx + 1;
    const name = asNonEmptyString(item.name) ?? `step_${idx + 1}`;
    const outcome = asNonEmptyString(item.outcome) ?? asNonEmptyString(item.status);
    const step: ProcessStep = {
      ...item,
      step: stepNum,
      name,
      started_at_ms: startedAtMs,
      ended_at_ms: endedAtMs,
      duration_ms: durationMs,
    };
    if (outcome !== undefined) {
      step.outcome = outcome;
    }
    if (asFiniteNumber(item.status_code) !== undefined) {
      step.status_code = asFiniteNumber(item.status_code);
    }
    steps.push(step);
  }
  return steps;
}

function normalizeService(record: Record<string, unknown>): LozaService {
  const rawService = record.service;
  if (typeof rawService === "string") {
    return rawService;
  }
  if (isRecord(rawService)) {
    const name = asNonEmptyString(rawService.name) ?? "";
    const version = asNonEmptyString(rawService.version);
    return {
      ...rawService,
      name,
      ...(version !== undefined ? { version } : {}),
    };
  }
  const dottedName = asNonEmptyString(record["service.name"]);
  if (dottedName) {
    const dottedVersion = asNonEmptyString(record["service.version"]);
    return dottedVersion ? { name: dottedName, version: dottedVersion } : { name: dottedName };
  }
  return "";
}

function normalizeDeployment(record: Record<string, unknown>): LozaDeployment | undefined {
  const nested = isRecord(record.deployment) ? (record.deployment as LozaDeployment) : undefined;
  const environment =
    asNonEmptyString(nested?.environment) ??
    asNonEmptyString(record["deployment.environment"]) ??
    asNonEmptyString(record.environment);
  const region =
    asNonEmptyString(nested?.region) ??
    asNonEmptyString(record["deployment.region"]) ??
    asNonEmptyString(record.region);

  if (!nested && !environment && !region) return undefined;
  return {
    ...(nested ?? {}),
    ...(environment !== undefined ? { environment } : {}),
    ...(region !== undefined ? { region } : {}),
  };
}

function normalizeHttp(record: Record<string, unknown>): LozaHttp | undefined {
  const nested = isRecord(record.http) ? (record.http as LozaHttp) : undefined;
  const method =
    asNonEmptyString(nested?.method) ??
    asNonEmptyString(record["http.method"]) ??
    asNonEmptyString(record.http_method) ??
    asNonEmptyString(record.method);
  const path =
    asNonEmptyString(nested?.path) ??
    asNonEmptyString(record["http.path"]) ??
    asNonEmptyString(record.http_path) ??
    asNonEmptyString(record.path);
  const route =
    asNonEmptyString(nested?.route) ??
    asNonEmptyString(record["http.route"]) ??
    asNonEmptyString(record.route);
  const statusCode =
    asFiniteNumber(nested?.status_code) ??
    asFiniteNumber(record["http.status_code"]) ??
    asFiniteNumber(record.http_status) ??
    asFiniteNumber(record.status_code);
  const host =
    asNonEmptyString(nested?.host) ??
    asNonEmptyString(record["http.host"]) ??
    asNonEmptyString(record.host);
  const userAgent =
    asNonEmptyString(nested?.user_agent) ??
    asNonEmptyString(record["http.user_agent"]) ??
    asNonEmptyString(record.user_agent);
  const clientIp =
    asNonEmptyString(nested?.client_ip) ??
    asNonEmptyString(record["http.client_ip"]);
  const url =
    asNonEmptyString(nested?.url) ??
    asNonEmptyString(record["http.url"]);

  if (
    !nested &&
    !method &&
    !path &&
    !route &&
    statusCode === undefined &&
    !host &&
    !userAgent &&
    !clientIp &&
    !url
  ) {
    return undefined;
  }

  return {
    ...(nested ?? {}),
    ...(method !== undefined ? { method } : {}),
    ...(path !== undefined ? { path } : {}),
    ...(route !== undefined ? { route } : {}),
    ...(statusCode !== undefined ? { status_code: statusCode } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(userAgent !== undefined ? { user_agent: userAgent } : {}),
    ...(clientIp !== undefined ? { client_ip: clientIp } : {}),
    ...(url !== undefined ? { url } : {}),
  };
}

function normalizeSdk(record: Record<string, unknown>): LozaSdk | undefined {
  const nested = isRecord(record.sdk) ? (record.sdk as LozaSdk) : undefined;
  const name =
    asNonEmptyString(nested?.name) ??
    asNonEmptyString(record["sdk.name"]) ??
    asNonEmptyString(record.sdk_name);
  const version =
    asNonEmptyString(nested?.version) ??
    asNonEmptyString(record["sdk.version"]) ??
    asNonEmptyString(record.sdk_version);
  const language =
    asNonEmptyString(nested?.language) ??
    asNonEmptyString(record["sdk.language"]);

  if (!nested && !name && !version && !language) return undefined;
  return {
    ...(nested ?? {}),
    ...(name !== undefined ? { name } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(language !== undefined ? { language } : {}),
  };
}

/**
 * Normalize either a canonical nested Loza event or a legacy flat / DuckDB projected row
 * into the canonical `LozaEvent` contract.
 */
export function normalizeLozaEvent(raw: LozaEvent | Record<string, unknown>): LozaEvent {
  const record = raw as Record<string, unknown>;
  const http = normalizeHttp(record);
  const deployment = normalizeDeployment(record);
  const error = getEventError(record);
  const sdk = normalizeSdk(record);
  const processes = normalizeProcessSteps(record.processes ?? record.process);

  const rawKind = asNonEmptyString(record.kind);
  const kind: LozaEventKind = rawKind && KIND_SET.has(rawKind) ? (rawKind as LozaEventKind) : "event";

  const rawLevel = asNonEmptyString(record.level)?.toLowerCase();
  const level: LozaEventLevel | undefined =
    rawLevel && LEVEL_SET.has(rawLevel) ? (rawLevel as LozaEventLevel) : undefined;

  const rawOutcome = asNonEmptyString(record.outcome);
  const outcome: LozaEventOutcome | undefined =
    rawOutcome && OUTCOME_SET.has(rawOutcome) ? (rawOutcome as LozaEventOutcome) : undefined;

  const rawEventState = asNonEmptyString(record.event_state);
  const eventState: LozaEventState | undefined =
    rawEventState && STATE_SET.has(rawEventState) ? (rawEventState as LozaEventState) : undefined;

  const statusCode =
    asFiniteNumber(record.status_code) ??
    asFiniteNumber(record.http_status) ??
    http?.status_code;
  const method =
    asNonEmptyString(record.method) ??
    asNonEmptyString(record.http_method) ??
    http?.method;
  const path =
    asNonEmptyString(record.path) ??
    asNonEmptyString(record.http_path) ??
    http?.path;
  const route = asNonEmptyString(record.route) ?? http?.route;
  const environment = asNonEmptyString(record.environment) ?? deployment?.environment;

  const normalized: LozaEvent = {
    event_id: asNonEmptyString(record.event_id) ?? "",
    timestamp: asNonEmptyString(record.timestamp) ?? "",
    schema_version: "v1",
    event_version: "v1",
    service: normalizeService(record),
    event: asNonEmptyString(record.event) ?? asNonEmptyString(record.event_name) ?? "",
    kind,
  };

  if (asNonEmptyString(record.version)) normalized.version = String(record.version);
  if (asNonEmptyString(record.release)) normalized.release = String(record.release);
  if (asNonEmptyString(record.trace_flags)) normalized.trace_flags = String(record.trace_flags);
  if (environment !== undefined) normalized.environment = environment;
  if (deployment !== undefined) normalized.deployment = deployment;
  if (isRecord(record.source)) normalized.source = record.source as LozaSource;
  if (asNonEmptyString(record.message)) normalized.message = String(record.message);
  if (level !== undefined) normalized.level = level;
  if (outcome !== undefined) normalized.outcome = outcome;
  if (asFiniteNumber(record.duration_ms) !== undefined) normalized.duration_ms = asFiniteNumber(record.duration_ms);
  if (asNonEmptyString(record.started_at)) normalized.started_at = String(record.started_at);
  if (asNonEmptyString(record.finished_at)) normalized.finished_at = String(record.finished_at);
  if (typeof record.partial === "boolean") normalized.partial = record.partial;
  if (asNonEmptyString(record.partial_reason)) {
    normalized.partial_reason = record.partial_reason as LozaPartialReason;
  }
  if (eventState !== undefined) normalized.event_state = eventState;
  if (asFiniteNumber(record.delivery_attempts) !== undefined) {
    normalized.delivery_attempts = asFiniteNumber(record.delivery_attempts);
  }
  if (asNonEmptyString(record.request_id)) normalized.request_id = String(record.request_id);
  if (asNonEmptyString(record.trace_id)) normalized.trace_id = String(record.trace_id);
  if (asNonEmptyString(record.span_id)) normalized.span_id = String(record.span_id);
  if (asNonEmptyString(record.parent_span_id)) normalized.parent_span_id = String(record.parent_span_id);
  if (asNonEmptyString(record.incident_id)) normalized.incident_id = String(record.incident_id);
  if (method !== undefined) normalized.method = method;
  if (path !== undefined) normalized.path = path;
  if (route !== undefined) normalized.route = route;
  if (statusCode !== undefined) normalized.status_code = statusCode;
  if (http !== undefined) normalized.http = http;
  if (error !== undefined) normalized.error = error;
  if (Array.isArray(record.errors)) normalized.errors = record.errors as LozaError[];
  if (isRecord(record.user)) normalized.user = record.user as LozaUser;
  if (isRecord(record.tenant)) normalized.tenant = record.tenant as LozaTenant;
  if (isRecord(record.workspace)) normalized.workspace = record.workspace as LozaWorkspace;
  if (isRecord(record.organization)) normalized.organization = record.organization as LozaOrganization;
  if (isRecord(record.pii)) normalized.pii = record.pii as LozaPii;
  if (isRecord(record.resource)) normalized.resource = record.resource;
  if (isRecord(record.attrs)) normalized.attrs = record.attrs;
  if (Array.isArray(record.checkpoints)) normalized.checkpoints = record.checkpoints as Checkpoint[];
  if (processes !== undefined) normalized.processes = processes;
  if (Array.isArray(record.groups)) normalized.groups = record.groups as LozaGroup[];
  if (Array.isArray(record.timers)) normalized.timers = record.timers as LozaTimer[];
  if (Array.isArray(record.links)) normalized.links = record.links as LozaLink[];
  if (sdk !== undefined) normalized.sdk = sdk;
  if (isRecord(record.collector)) normalized.collector = record.collector;
  if (isRecord(record.sampling)) normalized.sampling = record.sampling;
  if (isRecord(record.redaction)) normalized.redaction = record.redaction;

  return normalized;
}

/**
 * Normalize a query row at the API boundary while preserving aggregate / projected columns
 * (such as `event_count`, `bin`, or `count`).
 */
export function normalizeQueryRow(raw: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(raw)) return raw;

  const looksLikeEventRow =
    "event_id" in raw ||
    "timestamp" in raw ||
    "span_id" in raw ||
    "trace_id" in raw ||
    "event" in raw ||
    "event_name" in raw ||
    "processes" in raw ||
    "process" in raw ||
    "http_status" in raw ||
    "http_method" in raw ||
    "http_path" in raw ||
    "region" in raw ||
    "host" in raw;

  if (looksLikeEventRow) {
    const normalized = normalizeLozaEvent(raw);
    return {
      ...raw,
      ...normalized,
    };
  }

  // For grouped/aggregate rows (e.g. summarize count() by error_type), enrich canonical `error`
  // when legacy error fields are present while keeping all aggregate columns untouched.
  const error = getEventError(raw);
  if (error && !isRecord(raw.error)) {
    return {
      ...raw,
      error,
    };
  }

  return raw;
}
