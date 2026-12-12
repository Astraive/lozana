import { memo, useCallback, useMemo } from "react";
import { PanelWrapper, type PanelTableData } from "./PanelWrapper";
import { HeatmapGrid } from "@/components/charts/HeatmapGrid";
import { buildHeatmapData, MAX_HEATMAP_AXIS_LABELS } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

export { buildHeatmapData } from "@/lib/panel-math";

interface HeatmapPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

const EMPTY_ROWS: Record<string, unknown>[] = [];

const formatHeatmapPanelCellTitle = (x: string, y: string, value: number | undefined) =>
  value === undefined
    ? `${y} at ${x}: no observation`
    : `${y} at ${x}: ${value}`;

const HeatmapPanelContent = memo(function HeatmapPanelContent({
  rows,
  panelTitle,
}: {
  rows: Record<string, unknown>[];
  panelTitle: string;
}) {
  const heatmap = useMemo(() => buildHeatmapData(rows), [rows]);

  const renderedXLabels = useMemo(
    () => (heatmap ? heatmap.xLabels.slice(0, MAX_HEATMAP_AXIS_LABELS) : []),
    [heatmap],
  );
  const renderedYLabels = useMemo(
    () => (heatmap ? heatmap.yLabels.slice(0, MAX_HEATMAP_AXIS_LABELS) : []),
    [heatmap],
  );
  const getValue = useCallback(
    (x: string, y: string) => heatmap?.values.get(`${y}\u0000${x}`),
    [heatmap],
  );

  if (!heatmap) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 text-center text-xs text-muted-foreground">
        Heatmap queries must return unique x/time, y/bucket, and non-negative numeric value/count columns.
      </div>
    );
  }

  const isTruncated =
    heatmap.xLabels.length > MAX_HEATMAP_AXIS_LABELS ||
    heatmap.yLabels.length > MAX_HEATMAP_AXIS_LABELS;

  return (
    <div className="flex-1 flex flex-col justify-center">
      <HeatmapGrid
        xLabels={renderedXLabels}
        yLabels={renderedYLabels}
        getValue={getValue}
        minValue={0}
        maxValue={heatmap.maxValue}
        ariaLabel={`${panelTitle} heatmap grid`}
        formatCellTitle={formatHeatmapPanelCellTitle}
      />
      {isTruncated && (
        <p className="mt-1 text-[10px] text-muted-foreground font-mono">
          Showing {renderedXLabels.length} of {heatmap.xLabels.length} X labels and {renderedYLabels.length} of {heatmap.yLabels.length} Y labels (capped at {MAX_HEATMAP_AXIS_LABELS} per axis).
        </p>
      )}
    </div>
  );
});

export function HeatmapPanel({ panel, onEdit, onDelete, onDuplicate }: HeatmapPanelProps) {
  const buildSummary = (data: QueryResult | undefined): string | undefined => {
    const heatmap = buildHeatmapData(data?.rows ?? []);
    if (!heatmap) return undefined;
    return `${heatmap.yLabels.length} buckets × ${heatmap.xLabels.length} intervals, max ${heatmap.maxValue}`;
  };

  const buildTable = (data: QueryResult | undefined): PanelTableData | null => {
    const heatmap = buildHeatmapData(data?.rows ?? []);
    if (!heatmap) return null;
    const rows: Record<string, string | number>[] = [];
    for (const yLabel of heatmap.yLabels) {
      for (const xLabel of heatmap.xLabels) {
        const value = heatmap.values.get(`${yLabel}\u0000${xLabel}`);
        rows.push({
          bucket: yLabel,
          interval: xLabel,
          value: value === undefined ? "—" : value,
        });
      }
    }
    return {
      caption: `${panel.title} heatmap data`,
      columns: [
        { key: "bucket", label: "Bucket", align: "left" },
        { key: "interval", label: "Interval", align: "left" },
        { key: "value", label: "Value", align: "right" },
      ],
      rows,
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

        const rows = data?.rows ?? EMPTY_ROWS;
        if (rows.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No data for heatmap distribution.
            </div>
          );
        }

        return <HeatmapPanelContent rows={rows} panelTitle={panel.title} />;
      }}
    </PanelWrapper>
  );
}
