import { memo, useMemo } from "react";
import { PanelWrapper } from "./PanelWrapper";
import { buildHeatmapData, MAX_HEATMAP_AXIS_LABELS } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";

export { buildHeatmapData } from "@/lib/panel-math";

interface HeatmapPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

const EMPTY_ROWS: Record<string, unknown>[] = [];

const HeatmapPanelContent = memo(function HeatmapPanelContent({
  rows,
}: {
  rows: Record<string, unknown>[];
}) {
  const heatmap = useMemo(() => buildHeatmapData(rows), [rows]);

  if (!heatmap) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 text-center text-xs text-muted-foreground">
        Heatmap queries must return unique x/time, y/bucket, and non-negative numeric value/count columns.
      </div>
    );
  }

  const renderedXLabels = heatmap.xLabels.slice(0, MAX_HEATMAP_AXIS_LABELS);
  const renderedYLabels = heatmap.yLabels.slice(0, MAX_HEATMAP_AXIS_LABELS);
  const isTruncated =
    heatmap.xLabels.length > MAX_HEATMAP_AXIS_LABELS ||
    heatmap.yLabels.length > MAX_HEATMAP_AXIS_LABELS;

  return (
    <div className="flex-1 flex flex-col justify-center gap-1 overflow-x-auto py-2">
      {renderedYLabels.map((yLabel) => (
        <div key={yLabel} className="flex items-center gap-1.5 text-[10px] font-mono">
          <span className="w-20 text-right text-muted-foreground truncate" title={yLabel}>{yLabel}</span>
          <div className="flex-1 flex gap-1 h-5">
            {renderedXLabels.map((xLabel) => {
              const value = heatmap.values.get(`${yLabel}\u0000${xLabel}`);
              const intensity = value === undefined
                ? 0
                : value === 0 || heatmap.maxValue === 0
                ? 0.08
                : 0.18 + 0.82 * (value / heatmap.maxValue);
              return (
                <div
                  key={xLabel}
                  className="flex-1 min-w-4 rounded-sm hover:ring-1 hover:ring-primary"
                  style={{ backgroundColor: `rgb(59 130 246 / ${intensity})` }}
                  title={value === undefined ? `${yLabel} at ${xLabel}: no observation` : `${yLabel} at ${xLabel}: ${value}`}
                />
              );
            })}
          </div>
        </div>
      ))}
      {isTruncated && (
        <p className="mt-1 text-[10px] text-muted-foreground font-mono">
          Showing {renderedXLabels.length} of {heatmap.xLabels.length} X labels and {renderedYLabels.length} of {heatmap.yLabels.length} Y labels (capped at {MAX_HEATMAP_AXIS_LABELS} per axis).
        </p>
      )}
    </div>
  );
});

export function HeatmapPanel({ panel, onEdit, onDelete, onDuplicate }: HeatmapPanelProps) {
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

        const rows = data?.rows ?? EMPTY_ROWS;
        if (rows.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No data for heatmap distribution.
            </div>
          );
        }

        return <HeatmapPanelContent rows={rows} />;
      }}
    </PanelWrapper>
  );
}
