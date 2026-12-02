import { PanelWrapper } from "./PanelWrapper";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { finiteOr, firstFiniteValue } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";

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

export function TimeSeriesPanel({ panel, onEdit, onDelete, onDuplicate }: TimeSeriesPanelProps) {
  return (
    <PanelWrapper panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate}>
      {(data, isLoading) => {
        if (isLoading) {
          return (
            <div className="flex-1 flex items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          );
        }

        const rows = data?.rows ?? [];
        if (rows.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No time-series data found.
            </div>
          );
        }

        const configuredFields = panel.visualization?.yField
          ? [panel.visualization.yField]
          : null;
        const chartData = rows.map((r) => {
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

        return (
          <div className="flex-1 min-h-[160px] w-full">
            <TimeSeriesChart
              data={chartData}
              xField="timestamp"
              yField="value"
              color={panel.visualization?.color}
              chartType={panel.visualization?.chartType === "area" ? "area" : "line"}
            />
          </div>
        );
      }}
    </PanelWrapper>
  );
}
