
export const PANEL_TYPES = [
  "timeseries",
  "stat",
  "bar",
  "pie",
  "heatmap",
  "gauge",
  "table",
  "logstream",
  "tracelist",
  "markdown",
] as const;

export type PanelType = (typeof PANEL_TYPES)[number];
export interface Dashboard {
  id: string;
  title: string;
  name?: string; // alias
  description?: string;
  tags?: string[];
  timeRange?: string;
  variables: DashboardVariable[];
  panels: Panel[];
  createdAt: string;
  updatedAt: string;
  isPreset?: boolean;
}

export interface PanelPosition {
  x: number;
  y: number;
  w: number; // width in grid units (1-12)
  h: number; // height in grid units (1-12)
}

export interface Panel {
  id: string;
  title: string;
  description?: string;
  type: PanelType;
  query: string;
  content?: string; // For markdown panel
  position: PanelPosition;
  visualization?: PanelVisualization;
}

export const PANEL_VISUALIZATION_UNITS = [
  "none",
  "ms",
  "s",
  "bytes",
  "kb",
  "mb",
  "percent",
  "req/s",
  "count",
] as const;

export const PANEL_CHART_TYPES = ["line", "area", "stacked-bar", "grouped-bar"] as const;

export const DASHBOARD_VARIABLE_TYPES = ["query", "custom", "textbox"] as const;

export interface PanelVisualization {
  xField?: string;
  yField?: string;
  groupBy?: string;
  unit?: (typeof PANEL_VISUALIZATION_UNITS)[number];
  color?: string;
  chartType?: (typeof PANEL_CHART_TYPES)[number];
  thresholds?: Threshold[];
  sparkline?: boolean;
  gaugeMin?: number;
  gaugeMax?: number;
  decimalPlaces?: number;
  showLegend?: boolean;
}

export interface Threshold {
  value: number;
  color: string; // e.g. "green" | "yellow" | "red" | "#10b981"
  label?: string;
}

export interface DashboardVariable {
  id: string;
  name: string;
  label?: string;
  type: (typeof DASHBOARD_VARIABLE_TYPES)[number];
  query?: string;
  options?: string[];
  defaultValue?: string;
  currentValue?: string;
  includeAll?: boolean;
}

