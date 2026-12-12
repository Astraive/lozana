import { PanelWrapper, type PanelTableData } from "./PanelWrapper";
import { HeatmapGrid } from "@/components/charts/HeatmapGrid";
import { buildHeatmapData } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

export { buildHeatmapData } from "@/lib/panel-math";

interface HeatmapPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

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

        const rows = data?.rows ?? [];
        if (rows.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No data for heatmap distribution.
            </div>
          );
        }

        const heatmap = buildHeatmapData(rows);
        if (!heatmap) {
          return (
            <div className="flex-1 flex items-center justify-center px-6 text-center text-xs text-muted-foreground">
              Heatmap queries must return unique x/time, y/bucket, and non-negative numeric value/count columns.
            </div>
          );
        }

        return (
          <div className="flex-1 flex flex-col justify-center">
            <HeatmapGrid
              xLabels={heatmap.xLabels}
              yLabels={heatmap.yLabels}
              getValue={(x, y) => heatmap.values.get(`${y}\u0000${x}`)}
              minValue={0}
              maxValue={heatmap.maxValue}
              ariaLabel={`${panel.title} heatmap grid`}
              formatCellTitle={(x, y, value) =>
                value === undefined
                  ? `${y} at ${x}: no observation`
                  : `${y} at ${x}: ${value}`
              }
            />
          </div>
        );
      }}
    </PanelWrapper>
  );
}
