import {
  DASHBOARD_VARIABLE_TYPES,
  PANEL_CHART_TYPES,
  PANEL_TYPES,
  PANEL_VISUALIZATION_UNITS,
  type Dashboard,
  type DashboardVariable,
  type Panel,
  type PanelVisualization,
  type PanelPosition,
} from "@/types/dashboard";

export const STARTER_PRESETS: Dashboard[] = [
  {
    id: "preset-system-overview",
    title: "Loza System Overview",
    description: "High-level overview of wide-event ingestion, error rates, service latency, and active hosts",
    tags: ["system", "overview", "core"],
    timeRange: "1h",
    isPreset: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    variables: [
      {
        id: "var-service",
        name: "service",
        label: "Service",
        type: "query",
        query: "from events | distinct service",
        defaultValue: "all",
        currentValue: "all",
        includeAll: true,
      },
      {
        id: "var-env",
        name: "environment",
        label: "Environment",
        type: "custom",
        options: ["production", "staging", "dev"],
        defaultValue: "all",
        currentValue: "all",
        includeAll: true,
      },
    ],
    panels: [
      {
        id: "p-total-events",
        title: "Ingested Events",
        type: "stat",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize count()',
        position: { x: 0, y: 0, w: 3, h: 3 },
        visualization: { unit: "count", color: "#3b82f6", sparkline: true },
      },
      {
        id: "p-error-rate",
        title: "Error Rate",
        type: "stat",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize count() by level | where level = "error" or level = "fatal"',
        position: { x: 3, y: 0, w: 3, h: 3 },
        visualization: {
          unit: "count",
          color: "#ef4444",
          thresholds: [
            { value: 0, color: "#10b981", label: "OK" },
            { value: 10, color: "#f59e0b", label: "Warning" },
            { value: 50, color: "#ef4444", label: "Critical" },
          ],
        },
      },
      {
        id: "p-p95-latency",
        title: "P95 Latency",
        type: "stat",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize p95(duration_ms)',
        position: { x: 6, y: 0, w: 3, h: 3 },
        visualization: {
          unit: "ms",
          color: "#10b981",
          thresholds: [
            { value: 200, color: "#10b981" },
            { value: 500, color: "#f59e0b" },
            { value: 1000, color: "#ef4444" },
          ],
        },
      },
      {
        id: "p-active-services",
        title: "Active Services",
        type: "stat",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize dcount(service)',
        position: { x: 9, y: 0, w: 3, h: 3 },
        visualization: { unit: "count", color: "#8b5cf6" },
      },
      {
        id: "p-throughput-timeseries",
        title: "Event Throughput Over Time",
        description: "Event ingestion rate binned into 5-minute intervals",
        type: "timeseries",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize event_count = count() by bin(timestamp, 5m) | sort bin asc',
        position: { x: 0, y: 3, w: 8, h: 5 },
        visualization: { chartType: "area", color: "#3b82f6" },
      },
      {
        id: "p-level-breakdown",
        title: "Level Distribution",
        type: "pie",
        query: 'from events | where service = "$service" and environment = "$environment" | summarize count() by level',
        position: { x: 8, y: 3, w: 4, h: 5 },
        visualization: { showLegend: true },
      },
      {
        id: "p-top-errors-bar",
        title: "Errors by Service",
        type: "bar",
        query: 'from events | where service = "$service" and environment = "$environment" | where level = "error" or level = "fatal" | summarize event_count = count() by service | sort event_count desc | take 10',
        position: { x: 0, y: 8, w: 6, h: 5 },
        visualization: { color: "#ef4444" },
      },
      {
        id: "p-recent-events-table",
        title: "Recent High-Severity Events",
        type: "table",
        query: 'from events | where service = "$service" and environment = "$environment" | where level = "warn" or level = "error" or level = "fatal" | sort timestamp desc | take 25',
        position: { x: 6, y: 8, w: 6, h: 5 },
      },
    ],
  },
  {
    id: "preset-http-health",
    title: "HTTP API Health & Latency",
    description: "Request volumes, HTTP status code distribution (2xx/4xx/5xx), and latency percentiles",
    tags: ["http", "api", "latency"],
    timeRange: "1h",
    isPreset: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    variables: [
      {
        id: "var-service",
        name: "service",
        label: "Service",
        type: "query",
        query: "from events | distinct service",
        defaultValue: "all",
        currentValue: "all",
        includeAll: true,
      },
    ],
    panels: [
      {
        id: "p-http-req-volume",
        title: "Total HTTP Requests",
        type: "stat",
        query: 'from events | where service = "$service" | where status_code > 0 | summarize count()',
        position: { x: 0, y: 0, w: 4, h: 3 },
        visualization: { unit: "count", color: "#3b82f6" },
      },
      {
        id: "p-5xx-rate",
        title: "5xx Server Errors",
        type: "gauge",
        query: 'from events | where service = "$service" | where status_code >= 500 | summarize count()',
        position: { x: 4, y: 0, w: 4, h: 3 },
        visualization: {
          unit: "count",
          gaugeMin: 0,
          gaugeMax: 100,
          thresholds: [
            { value: 0, color: "#10b981" },
            { value: 5, color: "#f59e0b" },
            { value: 20, color: "#ef4444" },
          ],
        },
      },
      {
        id: "p-p99-latency",
        title: "P99 Response Time",
        type: "stat",
        query: 'from events | where service = "$service" | summarize p99(duration_ms)',
        position: { x: 8, y: 0, w: 4, h: 3 },
        visualization: { unit: "ms", color: "#f59e0b" },
      },
      {
        id: "p-status-timeseries",
        title: "HTTP Status Code Trends",
        type: "timeseries",
        query: 'from events | where service = "$service" | where status_code > 0 | summarize event_count = count() by status_code, bin(timestamp, 5m) | sort bin asc',
        position: { x: 0, y: 3, w: 8, h: 5 },
        visualization: { chartType: "line" },
      },
      {
        id: "p-slowest-routes",
        title: "Slowest Routes (P95 Latency)",
        type: "bar",
        query: 'from events | where service = "$service" | where route != "" | summarize p95_duration_ms = p95(duration_ms) by route | sort p95_duration_ms desc | take 8',
        position: { x: 8, y: 3, w: 4, h: 5 },
        visualization: { unit: "ms", color: "#f97316" },
      },
      {
        id: "p-failing-routes-table",
        title: "Recent 5xx Failures",
        type: "table",
        query: 'from events | where service = "$service" | where status_code >= 500 | sort timestamp desc | take 20',
        position: { x: 0, y: 8, w: 12, h: 5 },
      },
    ],
  },
  {
    id: "preset-error-intelligence",
    title: "Error & Exception Intelligence",
    description: "Failure grouping, panic diagnostics, unhandled exceptions, and error fingerprinting",
    tags: ["errors", "exceptions", "panics"],
    timeRange: "24h",
    isPreset: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    variables: [
      {
        id: "var-service",
        name: "service",
        label: "Service",
        type: "query",
        query: "from events | distinct service",
        defaultValue: "all",
        currentValue: "all",
        includeAll: true,
      },
    ],
    panels: [
      {
        id: "p-error-types-bar",
        title: "Errors by Exception Type",
        type: "bar",
        query: 'from events | where service = "$service" | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take 10',
        position: { x: 0, y: 0, w: 6, h: 5 },
        visualization: { color: "#ef4444" },
      },
      {
        id: "p-error-services-pie",
        title: "Failing Services Distribution",
        type: "pie",
        query: 'from events | where service = "$service" | where level = "error" or level = "fatal" | summarize count() by service',
        position: { x: 6, y: 0, w: 6, h: 5 },
        visualization: { showLegend: true },
      },
      {
        id: "p-unhandled-panics-table",
        title: "Unhandled Panics & Exceptions",
        type: "table",
        query: 'from events | where service = "$service" | where error.stack != "" | sort timestamp desc | take 25',
        position: { x: 0, y: 5, w: 12, h: 6 },
      },
    ],
  },
  {
    id: "preset-collector-infra",
    title: "Collector Infrastructure",
    description: "Collector ingest performance, DLQ buffers, sink health, and real-time live tail",
    tags: ["collector", "infrastructure", "sinks"],
    timeRange: "1h",
    isPreset: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    variables: [],
    panels: [
      {
        id: "p-collector-throughput",
        title: "Collector Ingest Rate",
        type: "stat",
        query: "from events | summarize count()",
        position: { x: 0, y: 0, w: 6, h: 3 },
        visualization: { unit: "count", color: "#10b981" },
      },
      {
        id: "p-dlq-count",
        title: "Quarantined / DLQ Events",
        type: "stat",
        query: 'from events | where outcome = "quarantined" or outcome = "rejected" | summarize count()',
        position: { x: 6, y: 0, w: 6, h: 3 },
        visualization: { unit: "count", color: "#ef4444" },
      },
      {
        id: "p-collector-live-stream",
        title: "Live Event Tail Stream",
        type: "logstream",
        query: "from events | take 100",
        position: { x: 0, y: 3, w: 12, h: 7 },
      },
    ],
  },
];

export function exportDashboardJson(dashboard: Dashboard): string {
  return JSON.stringify(dashboard, null, 2);
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalid(field: string): never {
  throw new Error(`Invalid dashboard JSON format: ${field}`);
}

function optionalString(object: JsonObject, field: string, label = field): void {
  if (field in object && typeof object[field] !== "string") invalid(`${label} must be a string`);
}

function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function parsePosition(value: unknown, index: number): PanelPosition {
  if (!isObject(value)) invalid(`panel ${index + 1} position must be an object`);
  for (const field of ["x", "y", "w", "h"] as const) {
    if (typeof value[field] !== "number" || !Number.isFinite(value[field])) {
      invalid(`panel ${index + 1} position.${field} must be a number`);
    }
  }
  for (const field of ["w", "h"] as const) {
    const dimension = value[field] as number;
    if (!Number.isInteger(dimension) || dimension < 1 || dimension > 12) {
      invalid(`panel ${index + 1} position.${field} must be an integer between 1 and 12`);
    }
  }
  return { x: value.x as number, y: value.y as number, w: value.w as number, h: value.h as number };
}

function parseVisualization(value: unknown, index: number): PanelVisualization {
  if (!isObject(value)) invalid(`panel ${index + 1} visualization must be an object`);
  for (const field of ["xField", "yField", "groupBy", "color"] as const) {
    optionalString(value, field, `panel ${index + 1} visualization.${field}`);
  }
  if ("unit" in value && !isOneOf(value.unit, PANEL_VISUALIZATION_UNITS)) {
    invalid(`panel ${index + 1} visualization.unit is invalid`);
  }
  if ("chartType" in value && !isOneOf(value.chartType, PANEL_CHART_TYPES)) {
    invalid(`panel ${index + 1} visualization.chartType is invalid`);
  }
  for (const field of ["sparkline", "showLegend"] as const) {
    if (field in value && typeof value[field] !== "boolean") {
      invalid(`panel ${index + 1} visualization.${field} must be a boolean`);
    }
  }
  for (const field of ["gaugeMin", "gaugeMax", "decimalPlaces"] as const) {
    if (field in value && (typeof value[field] !== "number" || !Number.isFinite(value[field]))) {
      invalid(`panel ${index + 1} visualization.${field} must be a number`);
    }
  }
  if ("thresholds" in value) {
    if (!Array.isArray(value.thresholds)) invalid(`panel ${index + 1} visualization.thresholds must be an array`);
    value.thresholds.forEach((threshold, thresholdIndex) => {
      if (!isObject(threshold) || typeof threshold.value !== "number" ||
          !Number.isFinite(threshold.value) || typeof threshold.color !== "string") {
        invalid(`panel ${index + 1} visualization.thresholds[${thresholdIndex}] is invalid`);
      }
      optionalString(threshold, "label");
    });
  }
  return value as PanelVisualization;
}

function parseVariable(value: unknown, index: number): DashboardVariable {
  if (!isObject(value)) invalid(`variable ${index + 1} must be an object`);
  if (typeof value.id !== "string" || typeof value.name !== "string") {
    invalid(`variable ${index + 1} id and name must be strings`);
  }
  if (!isOneOf(value.type, DASHBOARD_VARIABLE_TYPES)) invalid(`variable ${index + 1} type is invalid`);
  for (const field of ["label", "query", "defaultValue", "currentValue"] as const) {
    optionalString(value, field);
  }
  if ("options" in value &&
      (!Array.isArray(value.options) || value.options.some((option) => typeof option !== "string"))) {
    invalid(`variable ${index + 1} options must be an array of strings`);
  }
  if ("includeAll" in value && typeof value.includeAll !== "boolean") {
    invalid(`variable ${index + 1} includeAll must be a boolean`);
  }
  return value as unknown as DashboardVariable;
}

function parsePanel(value: unknown, index: number): Panel {
  if (!isObject(value)) invalid(`panel ${index + 1} must be a non-null object`);
  for (const field of ["id", "title", "description", "query", "content"] as const) {
    optionalString(value, field);
  }
  if ("type" in value && !isOneOf(value.type, PANEL_TYPES)) invalid(`panel ${index + 1} type is invalid`);
  const defaultPosition = {
    x: (index % 2) * 6,
    y: Math.floor(index / 2) * 4,
    w: 6,
    h: 4,
  };
  const position = "position" in value ? parsePosition(value.position, index) : defaultPosition;
  const visualization = "visualization" in value
    ? parseVisualization(value.visualization, index)
    : undefined;
  return {
    id: (value.id as string) || `panel-${index + 1}`,
    title: (value.title as string) || "Untitled Panel",
    description: value.description as string | undefined,
    type: (value.type as Panel["type"] | undefined) || "timeseries",
    query: (value.query as string) || "from events | limit 100",
    content: value.content as string | undefined,
    position,
    visualization,
  };
}

export function importDashboardJson(jsonString: string): Dashboard {
  const parsed: unknown = JSON.parse(jsonString);
  if (!isObject(parsed)) invalid("dashboard must be an object");
  if (typeof parsed.title !== "string" || !parsed.title || !Array.isArray(parsed.panels)) {
    invalid("missing title or panels array");
  }

  optionalString(parsed, "description");
  if ("tags" in parsed &&
      (!Array.isArray(parsed.tags) || parsed.tags.some((tag) => typeof tag !== "string"))) {
    invalid("tags must be an array of strings");
  }
  optionalString(parsed, "timeRange");
  if ("variables" in parsed && !Array.isArray(parsed.variables)) {
    invalid("variables must be an array");
  }

  const variables = Array.isArray(parsed.variables) ? parsed.variables.map(parseVariable) : [];
  const panels = parsed.panels.map(parsePanel);
  const panelIds = new Set<string>();
  panels.forEach((panel, index) => {
    if (panelIds.has(panel.id)) invalid(`panel ${index + 1} id "${panel.id}" is duplicated`);
    panelIds.add(panel.id);
  });
  const now = new Date().toISOString();
  return {
    id: "dash-" + Math.random().toString(36).substring(2, 9),
    title: parsed.title,
    description: (parsed.description as string | undefined) || "",
    tags: (parsed.tags as string[] | undefined) || [],
    timeRange: (parsed.timeRange as string | undefined) || "1h",
    variables,
    panels,
    createdAt: now,
    updatedAt: now,
    isPreset: false,
  };
}
