export type ColumnRole = "temporal" | "numeric" | "categorical";

export type ExploreViewKey = "table" | "timeseries" | "bar" | "pie" | "json";

export interface ColumnInfo {
  name: string;
  role: ColumnRole;
  distinctCount: number;
  isNonNegative?: boolean;
}

export interface ResultSchema {
  columns: ColumnInfo[];
  temporalColumns: string[];
  numericColumns: string[];
  nonNegativeNumericColumns: string[];
  categoricalColumns: string[];
  isRawEvents: boolean;
  rowCount: number;
  signature: string;
}

export interface ViewAvailability {
  enabled: boolean;
  reason?: string;
}

export interface ChartSeriesDescriptor {
  key: string;
  label: string;
  color: string;
}

export interface ExploreChartConfig {
  timeseries: {
    xField: string;
    yFields: string[];
    seriesField: string;
  };
  bar: {
    xField: string;
    yFields: string[];
  };
  pie: {
    categoryField: string;
    valueField: string;
    topN: number;
  };
}

export const MAX_CHART_SERIES = 10;
export const DEFAULT_PIE_TOP_N = 8;
export const PIE_TOP_N_OPTIONS = [5, 8, 10, 15] as const;

export const CHART_SERIES_COLORS = [
  "#22d3ee", // cyan
  "#a78bfa", // violet
  "#f59e0b", // amber
  "#34d399", // emerald
  "#fb7185", // rose
  "#38bdf8", // sky
  "#fb923c", // orange
  "#f472b6", // pink
  "#2dd4bf", // teal
  "#818cf8", // indigo
] as const;

const SAMPLE_LIMIT = 100;
const DEFAULT_MAX_MULTI_METRICS = 5;

const TEMPORAL_EXACT_NAMES = new Set([
  "bin",
  "bin_timestamp",
  "timestamp",
  "time",
  "time_bucket",
  "bucket_time",
  "started_at",
  "finished_at",
  "received_at",
  "created_at",
  "updated_at",
]);

const CATEGORICAL_OVERRIDE_NAMES = new Set([
  "status_code",
  "http_status",
  "event_id",
  "trace_id",
  "span_id",
  "parent_span_id",
  "request_id",
  "incident_id",
  "deployment_id",
  "user_id",
  "tenant_id",
]);

const RAW_EVENT_STRUCTURAL_COLUMNS = new Set([
  "event_id",
  "received_at",
  "event_state",
  "span_id",
  "parent_span_id",
  "sdk_name",
  "sdk_version",
  "schema_version",
  "event_version",
  "attrs",
  "process",
  "checkpoints",
  "error_stack",
]);

const AGGREGATE_COLUMN_PATTERNS = [
  /^event_count$/i,
  /^count_?$/i,
  /^sum(_.+)?$/i,
  /^avg(_.+)?$/i,
  /^min(_.+)?$/i,
  /^max(_.+)?$/i,
  /^p\d{2}(_.+)?$/i,
  /^percentile_\d+(_.+)?$/i,
  /^dcount(_.+)?$/i,
];

const PREFERRED_PRIMARY_METRICS = [
  "event_count",
  "count_",
  "count",
  "value",
  "sum",
  "avg",
  "p95_duration_ms",
  "p99_duration_ms",
  "p50_duration_ms",
  "max_duration_ms",
  "duration_ms",
];

const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const TIME_ONLY_RE = /^\d{2}:\d{2}(?::\d{2})?$/;

export function getSeriesColor(index: number): string {
  return CHART_SERIES_COLORS[index % CHART_SERIES_COLORS.length];
}

/**
 * Nullish-safe finite number parser.
 * Preserves `0` and numeric strings like `"0"` or `"42.5"`.
 * Rejects `null`, `undefined`, booleans, empty/whitespace strings, NaN, and Infinity.
 */
export function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function isTemporalColumnName(name: string): boolean {
  const lower = name.toLowerCase();
  if (TEMPORAL_EXACT_NAMES.has(lower)) return true;
  return lower.endsWith("_at") || lower.endsWith("_timestamp") || lower.endsWith("_time");
}

function isTemporalValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (ISO_DATE_RE.test(trimmed) || TIME_ONLY_RE.test(trimmed)) return true;
  if (/^\d{4}[-/]\d{2}[-/]\d{2}/.test(trimmed)) {
    return !Number.isNaN(Date.parse(trimmed));
  }
  return false;
}

function isAggregateColumnName(name: string): boolean {
  return AGGREGATE_COLUMN_PATTERNS.some((pattern) => pattern.test(name));
}

function isCategoricalOverride(name: string): boolean {
  const lower = name.toLowerCase();
  return CATEGORICAL_OVERRIDE_NAMES.has(lower) || lower.endsWith("_status_code");
}

function isObjectOrArray(value: unknown): boolean {
  return typeof value === "object" && value !== null;
}

function detectRawEvents(columnNames: string[], numericColumns: string[]): boolean {
  if (columnNames.length === 0) return false;
  const colSet = new Set(columnNames.map((c) => c.toLowerCase()));
  const hasAggregateMetric = numericColumns.some((c) => isAggregateColumnName(c));
  const hasBin = colSet.has("bin") || colSet.has("bin_timestamp") || colSet.has("time_bucket");

  // Presence of event_id without an aggregate metric is a strong raw-event signal.
  if (colSet.has("event_id") && !hasAggregateMetric) {
    return true;
  }

  // Raw Loza event rows carry multiple structural fields alongside timestamp without bins/aggregates.
  if (!hasBin && !hasAggregateMetric && colSet.has("timestamp")) {
    let structuralHits = 0;
    for (const col of colSet) {
      if (RAW_EVENT_STRUCTURAL_COLUMNS.has(col)) structuralHits += 1;
    }
    if (structuralHits >= 2) return true;
    // Also detect projected raw event rows like timestamp + service + level + message/event/kind
    const rawCoreHits = ["service", "level", "event", "kind", "outcome", "message"].filter((c) =>
      colSet.has(c)
    ).length;
    if (rawCoreHits >= 3) return true;
  }

  return false;
}

/**
 * Inspect `columns` and sampled `rows` client-side to classify every column as
 * temporal, numeric, or categorical and detect raw unaggregated event rows.
 */
export function analyzeQueryResultSchema(
  columns: string[],
  rows: Record<string, unknown>[]
): ResultSchema {
  const sample = rows.slice(0, SAMPLE_LIMIT);
  const discoveredNames: string[] = [];
  const seen = new Set<string>();

  for (const col of columns) {
    if (col && !seen.has(col)) {
      seen.add(col);
      discoveredNames.push(col);
    }
  }
  if (discoveredNames.length === 0) {
    for (const row of sample) {
      for (const key of Object.keys(row)) {
        if (!seen.has(key)) {
          seen.add(key);
          discoveredNames.push(key);
        }
      }
    }
  }

  const columnInfos: ColumnInfo[] = [];
  const temporalColumns: string[] = [];
  const numericColumns: string[] = [];
  const nonNegativeNumericColumns: string[] = [];
  const categoricalColumns: string[] = [];

  for (const name of discoveredNames) {
    const nonNullValues: unknown[] = [];
    const distinctValues = new Set<string>();

    for (const row of sample) {
      const val = row[name];
      if (val !== undefined && val !== null && val !== "") {
        nonNullValues.push(val);
        if (!isObjectOrArray(val)) {
          distinctValues.add(String(val));
        }
      }
    }

    // Skip pure nested object/array columns (e.g., attrs, process, checkpoints)
    if (nonNullValues.length > 0 && nonNullValues.every(isObjectOrArray)) {
      continue;
    }

    const nameIsTemporal = isTemporalColumnName(name);
    const valuesAreTemporal =
      nonNullValues.length > 0 && nonNullValues.every((val) => isTemporalValue(val));

    if (valuesAreTemporal || (nameIsTemporal && nonNullValues.length === 0)) {
      columnInfos.push({
        name,
        role: "temporal",
        distinctCount: distinctValues.size,
      });
      temporalColumns.push(name);
      continue;
    }

    if (nameIsTemporal && nonNullValues.some((val) => isTemporalValue(val))) {
      columnInfos.push({
        name,
        role: "temporal",
        distinctCount: distinctValues.size,
      });
      temporalColumns.push(name);
      continue;
    }

    if (!isCategoricalOverride(name) && nonNullValues.length > 0) {
      let finiteCount = 0;
      let nonNumericCount = 0;
      let hasNegative = false;

      for (const val of nonNullValues) {
        const parsed = toFiniteNumber(val);
        if (parsed !== undefined) {
          finiteCount += 1;
          if (parsed < 0) hasNegative = true;
        } else {
          nonNumericCount += 1;
        }
      }

      if (finiteCount > 0 && nonNumericCount === 0) {
        const isNonNegative = !hasNegative;
        columnInfos.push({
          name,
          role: "numeric",
          distinctCount: distinctValues.size,
          isNonNegative,
        });
        numericColumns.push(name);
        if (isNonNegative) {
          nonNegativeNumericColumns.push(name);
        }
        continue;
      }
    }

    columnInfos.push({
      name,
      role: "categorical",
      distinctCount: distinctValues.size,
    });
    categoricalColumns.push(name);
  }

  const isRawEvents = detectRawEvents(discoveredNames, numericColumns);
  const signature = `${discoveredNames.join("\u0000")}|${temporalColumns.join(",")}|${numericColumns.join(",")}|${categoricalColumns.join(",")}|${isRawEvents ? "raw" : "agg"}`;

  return {
    columns: columnInfos,
    temporalColumns,
    numericColumns,
    nonNegativeNumericColumns,
    categoricalColumns,
    isRawEvents,
    rowCount: rows.length,
    signature,
  };
}

/**
 * Determine which Explore views are enabled for the analyzed result schema,
 * returning descriptive tooltip reasons for disabled views.
 */
export function getExploreViewAvailability(
  schema: ResultSchema
): Record<ExploreViewKey, ViewAvailability> {
  const noRowsReason = "Run a query that returns rows to visualize";

  let timeseries: ViewAvailability;
  if (schema.rowCount === 0) {
    timeseries = { enabled: false, reason: noRowsReason };
  } else if (schema.isRawEvents) {
    timeseries = {
      enabled: false,
      reason: "Raw events cannot be plotted; add a summarize ... by bin(timestamp, ...) stage",
    };
  } else if (schema.temporalColumns.length === 0) {
    timeseries = { enabled: false, reason: "Requires a temporal column" };
  } else if (schema.numericColumns.length === 0) {
    timeseries = { enabled: false, reason: "Requires a numeric metric column" };
  } else {
    timeseries = { enabled: true };
  }

  let bar: ViewAvailability;
  if (schema.rowCount === 0) {
    bar = { enabled: false, reason: noRowsReason };
  } else if (schema.isRawEvents) {
    bar = {
      enabled: false,
      reason: "Raw events cannot be plotted; add a summarize stage",
    };
  } else if (schema.categoricalColumns.length === 0) {
    bar = { enabled: false, reason: "Requires a categorical column" };
  } else if (schema.numericColumns.length === 0) {
    bar = { enabled: false, reason: "Requires a numeric metric column" };
  } else {
    bar = { enabled: true };
  }

  let pie: ViewAvailability;
  if (schema.rowCount === 0) {
    pie = { enabled: false, reason: noRowsReason };
  } else if (schema.isRawEvents) {
    pie = {
      enabled: false,
      reason: "Raw events cannot be plotted; add a summarize stage",
    };
  } else if (schema.categoricalColumns.length === 0) {
    pie = { enabled: false, reason: "Requires a categorical column" };
  } else if (schema.numericColumns.length === 0) {
    pie = { enabled: false, reason: "Requires a numeric metric column" };
  } else if (schema.nonNegativeNumericColumns.length === 0) {
    pie = { enabled: false, reason: "Requires a non-negative numeric column" };
  } else {
    pie = { enabled: true };
  }

  return {
    table: { enabled: true },
    timeseries,
    bar,
    pie,
    json: { enabled: true },
  };
}

function pickPreferredMetric(numericColumns: string[]): string {
  for (const preferred of PREFERRED_PRIMARY_METRICS) {
    if (numericColumns.includes(preferred)) return preferred;
  }
  return numericColumns[0] ?? "";
}

function pickDefaultSeriesColumn(schema: ResultSchema): string {
  if (schema.categoricalColumns.length === 0) return "";
  // Prefer a low-cardinality categorical column (e.g. status_code, service, level)
  const catInfos = schema.columns.filter((c) => c.role === "categorical");
  const sorted = [...catInfos].sort((a, b) => a.distinctCount - b.distinctCount);
  return sorted[0]?.name ?? schema.categoricalColumns[0] ?? "";
}

/** Compute sensible default Explore chart column selections for a result schema. */
export function getDefaultChartConfig(schema: ResultSchema): ExploreChartConfig {
  const primaryNumeric = pickPreferredMetric(schema.numericColumns);
  const primaryNonNegative = pickPreferredMetric(schema.nonNegativeNumericColumns);
  const defaultSeries = pickDefaultSeriesColumn(schema);

  // For multi-metric ungrouped time series (e.g. latency-timeseries), plot all metrics up to 5.
  // For grouped time series (e.g. http-status-breakdown), pivot on the primary metric by series.
  const tsYFields =
    defaultSeries && primaryNumeric
      ? [primaryNumeric]
      : schema.numericColumns.slice(0, DEFAULT_MAX_MULTI_METRICS);

  return {
    timeseries: {
      xField: schema.temporalColumns[0] ?? "",
      yFields: tsYFields,
      seriesField: defaultSeries,
    },
    bar: {
      xField: schema.categoricalColumns[0] ?? "",
      yFields: primaryNumeric ? [primaryNumeric] : [],
    },
    pie: {
      categoryField: schema.categoricalColumns[0] ?? "",
      valueField: primaryNonNegative,
      topN: DEFAULT_PIE_TOP_N,
    },
  };
}

/**
 * Keep user selections when the result schema signature is unchanged;
 * reset to analyzer defaults whenever result columns or shape change.
 */
export function reconcileChartConfig(
  prevConfig: ExploreChartConfig,
  prevSignature: string,
  schema: ResultSchema
): ExploreChartConfig {
  if (prevSignature !== schema.signature) {
    return getDefaultChartConfig(schema);
  }

  const defaults = getDefaultChartConfig(schema);

  const tsX = schema.temporalColumns.includes(prevConfig.timeseries.xField)
    ? prevConfig.timeseries.xField
    : defaults.timeseries.xField;
  const tsSeries =
    prevConfig.timeseries.seriesField === "" ||
    schema.categoricalColumns.includes(prevConfig.timeseries.seriesField)
      ? prevConfig.timeseries.seriesField
      : defaults.timeseries.seriesField;
  const validTsY = prevConfig.timeseries.yFields.filter((f) => schema.numericColumns.includes(f));
  const tsY = validTsY.length > 0 ? validTsY : defaults.timeseries.yFields;

  const barX = schema.categoricalColumns.includes(prevConfig.bar.xField)
    ? prevConfig.bar.xField
    : defaults.bar.xField;
  const validBarY = prevConfig.bar.yFields.filter((f) => schema.numericColumns.includes(f));
  const barY = validBarY.length > 0 ? validBarY : defaults.bar.yFields;

  const pieCat = schema.categoricalColumns.includes(prevConfig.pie.categoryField)
    ? prevConfig.pie.categoryField
    : defaults.pie.categoryField;
  const pieVal = schema.nonNegativeNumericColumns.includes(prevConfig.pie.valueField)
    ? prevConfig.pie.valueField
    : defaults.pie.valueField;

  return {
    timeseries: {
      xField: tsX,
      yFields: tsSeries ? [tsY[0]].filter(Boolean) : tsY,
      seriesField: tsSeries,
    },
    bar: {
      xField: barX,
      yFields: barY,
    },
    pie: {
      categoryField: pieCat,
      valueField: pieVal,
      topN: prevConfig.pie.topN > 0 ? prevConfig.pie.topN : DEFAULT_PIE_TOP_N,
    },
  };
}

export interface ExploreTimeSeriesResult {
  data: Record<string, unknown>[];
  series: ChartSeriesDescriptor[];
  totalSeriesCount: number;
  truncatedSeriesCount: number;
}

/**
 * Build chart data and series descriptors for Explore's Time Series view.
 * - Without `seriesField`: plots each selected `yField` as its own line (capped at `maxSeries`).
 * - With `seriesField`: pivots rows by `(xField, seriesField)` using `yFields[0]`,
 *   keeping the top `maxSeries` series by total magnitude and reporting overflow.
 */
export function buildExploreTimeSeriesData(
  rows: Record<string, unknown>[],
  options: {
    xField: string;
    yFields: string[];
    seriesField?: string;
    maxSeries?: number;
  }
): ExploreTimeSeriesResult {
  const { xField, yFields, seriesField, maxSeries = MAX_CHART_SERIES } = options;
  if (!xField || yFields.length === 0 || rows.length === 0) {
    return { data: [], series: [], totalSeriesCount: 0, truncatedSeriesCount: 0 };
  }

  if (!seriesField) {
    const activeMetrics = yFields.slice(0, maxSeries);
    const series: ChartSeriesDescriptor[] = activeMetrics.map((metric, idx) => ({
      key: metric,
      label: metric,
      color: getSeriesColor(idx),
    }));

    const data = rows.map((row) => {
      const point: Record<string, unknown> = {
        [xField]: String(row[xField] ?? ""),
      };
      for (const metric of activeMetrics) {
        const parsed = toFiniteNumber(row[metric]);
        point[metric] = parsed !== undefined ? parsed : null;
      }
      return point;
    });

    return {
      data,
      series,
      totalSeriesCount: yFields.length,
      truncatedSeriesCount: Math.max(0, yFields.length - maxSeries),
    };
  }

  // Pivoted grouped series mode
  const metricField = yFields[0];
  const seriesTotals = new Map<string, { sum: number; count: number; firstIndex: number }>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rawSeries = row[seriesField];
    const seriesKey = rawSeries === undefined || rawSeries === null || rawSeries === ""
      ? "(empty)"
      : String(rawSeries);
    const val = toFiniteNumber(row[metricField]);
    const existing = seriesTotals.get(seriesKey);
    if (existing) {
      existing.sum += val !== undefined ? Math.abs(val) : 0;
      existing.count += 1;
    } else {
      seriesTotals.set(seriesKey, {
        sum: val !== undefined ? Math.abs(val) : 0,
        count: 1,
        firstIndex: i,
      });
    }
  }

  const allSeriesKeys = Array.from(seriesTotals.keys());
  const totalSeriesCount = allSeriesKeys.length;

  let selectedKeys: string[];
  if (totalSeriesCount > maxSeries) {
    selectedKeys = [...allSeriesKeys]
      .sort((a, b) => {
        const infoA = seriesTotals.get(a)!;
        const infoB = seriesTotals.get(b)!;
        if (infoB.sum !== infoA.sum) return infoB.sum - infoA.sum;
        if (infoB.count !== infoA.count) return infoB.count - infoA.count;
        return infoA.firstIndex - infoB.firstIndex;
      })
      .slice(0, maxSeries);
  } else {
    selectedKeys = allSeriesKeys;
  }

  const selectedSet = new Set(selectedKeys);
  const buckets = new Map<string, Record<string, unknown>>();

  for (const row of rows) {
    const xVal = String(row[xField] ?? "");
    const rawSeries = row[seriesField];
    const seriesKey = rawSeries === undefined || rawSeries === null || rawSeries === ""
      ? "(empty)"
      : String(rawSeries);

    let bucket = buckets.get(xVal);
    if (!bucket) {
      bucket = { [xField]: xVal };
      buckets.set(xVal, bucket);
    }

    if (!selectedSet.has(seriesKey)) continue;
    const val = toFiniteNumber(row[metricField]);
    if (val === undefined) continue;

    const prev = bucket[seriesKey];
    bucket[seriesKey] = typeof prev === "number" ? prev + val : val;
  }

  const series: ChartSeriesDescriptor[] = selectedKeys.map((key, idx) => ({
    key,
    label: key,
    color: getSeriesColor(idx),
  }));

  return {
    data: Array.from(buckets.values()),
    series,
    totalSeriesCount,
    truncatedSeriesCount: Math.max(0, totalSeriesCount - selectedKeys.length),
  };
}

export interface ExploreBarResult {
  data: Record<string, unknown>[];
  series: ChartSeriesDescriptor[];
}

/**
 * Build chart data and series descriptors for Explore's Bar view.
 * Preserves zero values and aggregates duplicate category keys when present.
 */
export function buildExploreBarData(
  rows: Record<string, unknown>[],
  options: {
    xField: string;
    yFields: string[];
    limit?: number;
  }
): ExploreBarResult {
  const { xField, yFields, limit = 20 } = options;
  if (!xField || yFields.length === 0 || rows.length === 0) {
    return { data: [], series: [] };
  }

  const activeMetrics = yFields.slice(0, MAX_CHART_SERIES);
  const buckets = new Map<string, Record<string, unknown>>();

  for (const row of rows) {
    const rawCat = row[xField];
    const category = rawCat === undefined || rawCat === null || rawCat === ""
      ? "(empty)"
      : String(rawCat);

    let hasAnyFinite = false;
    const parsedValues: Record<string, number> = {};
    for (const metric of activeMetrics) {
      const val = toFiniteNumber(row[metric]);
      if (val !== undefined) {
        parsedValues[metric] = val;
        hasAnyFinite = true;
      }
    }
    if (!hasAnyFinite) continue;

    let entry = buckets.get(category);
    if (!entry) {
      if (buckets.size >= limit) continue;
      entry = { [xField]: category };
      buckets.set(category, entry);
    }

    for (const metric of activeMetrics) {
      if (metric in parsedValues) {
        const prev = entry[metric];
        entry[metric] = typeof prev === "number" ? prev + parsedValues[metric] : parsedValues[metric];
      }
    }
  }

  const series: ChartSeriesDescriptor[] = activeMetrics.map((metric, idx) => ({
    key: metric,
    label: metric,
    color: getSeriesColor(idx),
  }));

  return {
    data: Array.from(buckets.values()),
    series,
  };
}

export interface PieSlice {
  name: string;
  value: number;
}

export interface ExplorePieResult {
  data: PieSlice[];
  otherCount: number;
}

/**
 * Build pie slices for a single non-negative numeric metric,
 * slicing to `topN` categories and aggregating remaining categories into `"Other"`.
 */
export function buildExplorePieData(
  rows: Record<string, unknown>[],
  options: {
    categoryField: string;
    valueField: string;
    topN?: number;
  }
): ExplorePieResult {
  const { categoryField, valueField, topN = DEFAULT_PIE_TOP_N } = options;
  if (!categoryField || !valueField || rows.length === 0) {
    return { data: [], otherCount: 0 };
  }

  const totals = new Map<string, number>();

  for (const row of rows) {
    const val = toFiniteNumber(row[valueField]);
    if (val === undefined || val < 0) continue;
    const rawCat = row[categoryField];
    const name = rawCat === undefined || rawCat === null || rawCat === ""
      ? "(empty)"
      : String(rawCat);
    totals.set(name, (totals.get(name) ?? 0) + val);
  }

  const sorted: PieSlice[] = Array.from(totals.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  if (sorted.length <= topN) {
    return { data: sorted, otherCount: 0 };
  }

  const topSlices = sorted.slice(0, topN);
  const rest = sorted.slice(topN);
  const otherValue = rest.reduce((acc, item) => acc + item.value, 0);

  return {
    data: [...topSlices, { name: "Other", value: otherValue }],
    otherCount: rest.length,
  };
}
