import { PanelWrapper, type PanelTableData } from "./PanelWrapper";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { finiteOr, firstFiniteValue } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

const FALLBACK_VALUE_FIELDS = [
  "event_count",
  "count_",
  "count",
  "p95_duration_ms",
  "p99_duration_ms",
  "duration_ms",
];

interface TimeSeriesPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

function extractTimeSeriesRows(panel: Panel, data: QueryResult | undefined) {
  const rows = data?.rows ?? [];
  const configuredFields = panel.visualization?.yField
    ? [panel.visualization.yField]
    : null;
  return rows.map((r) => {
    const timestamp = String(r.bin ?? r.bin_timestamp ?? r.timestamp ?? "");
    const configuredValue = configuredFields
      ? firstFiniteValue(r, configuredFields)
      : undefined;
    const value =
      configuredValue ??
      firstFiniteValue(r, FALLBACK_VALUE_FIELDS) ??
      finiteOr(Object.values(r)[1], 0);
    const service = String(r.service ?? r.status_code ?? "series");
    return { timestamp, value, service };
  });
}

export function TimeSeriesPanel({ panel, onEdit, onDelete, onDuplicate }: TimeSeriesPanelProps) {
  const unit = panel.visualization?.unit;
  const unitSuffix = unit && unit !== "none" && unit !== "count" ? ` ${unit}` : "";

  const buildSummary = (data: QueryResult | undefined): string | undefined => {
    const chartData = extractTimeSeriesRows(panel, data);
    if (chartData.length === 0) return undefined;
    let peak = chartData[0];
    for (const point of chartData) {
      if (point.value > peak.value) peak = point;
    }
    return `Peak ${peak.value}${unitSuffix}${peak.timestamp ? ` at ${peak.timestamp}` : ""}`;
  };

  const buildTable = (data: QueryResult | undefined): PanelTableData | null => {
    const chartData = extractTimeSeriesRows(panel, data);
    if (chartData.length === 0) return null;
    return {
      caption: `${panel.title} time-series data`,
      columns: [
        { key: "timestamp", label: "Timestamp", align: "left" },
        { key: "service", label: "Series", align: "left" },
        { key: "value", label: unitSuffix ? `Value (${unitSuffix.trim()})` : "Value", align: "right" },
      ],
      rows: chartData.map((point) => ({
        timestamp: point.timestamp,
        service: point.service,
        value: point.value,
      })),
    };
  };

  return (
    <PanelWrapper
      panel={panel}
      onEdit={onEdit}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      summary={buildSummary}
      tableData={buildTable}
    >
      {(data, isLoading) => {
        if (isLoading) {
          return (
            <div className="flex-1 flex items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          );
        }

        const chartData = extractTimeSeriesRows(panel, data);
        if (chartData.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No time-series data found.
            </div>
          );
        }

        return (
          <div className="flex-1 min-h-[160px] w-full">
            <TimeSeriesChart
              data={chartData}
              xField="timestamp"
              yField="value"
              title={panel.title}
              summary={buildSummary(data)}
              color={panel.visualization?.color}
              chartType={panel.visualization?.chartType === "area" ? "area" : "line"}
            />
          </div>
        );
      }}
    </PanelWrapper>
  );
}
