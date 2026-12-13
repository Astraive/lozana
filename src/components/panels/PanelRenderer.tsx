import { lazy, memo, Suspense } from "react";
import { StatPanel } from "./StatPanel";
import { TimeSeriesPanel } from "./TimeSeriesPanel";
import { BarPanel } from "./BarPanel";
import { PiePanel } from "./PiePanel";
import { HeatmapPanel } from "./HeatmapPanel";
import { GaugePanel } from "./GaugePanel";
import { TablePanel } from "./TablePanel";
import { LogStreamPanel } from "./LogStreamPanel";
import { TraceListPanel } from "./TraceListPanel";
import type { Panel } from "@/types/dashboard";

const MarkdownPanel = lazy(() =>
  import("./MarkdownPanel").then((mod) => ({ default: mod.MarkdownPanel }))
);

function MarkdownPanelFallback() {
  return (
    <div className="flex h-full min-h-[120px] items-center justify-center rounded-lg border border-border bg-card">
      <div className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
    </div>
  );
}

interface PanelRendererProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

export const PanelRenderer = memo(function PanelRenderer({
  panel,
  onEdit,
  onDelete,
  onDuplicate,
}: PanelRendererProps) {
  switch (panel.type) {
    case "stat":
      return <StatPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "timeseries":
      return <TimeSeriesPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "bar":
      return <BarPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "pie":
      return <PiePanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "heatmap":
      return <HeatmapPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "gauge":
      return <GaugePanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "table":
      return <TablePanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "logstream":
      return <LogStreamPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "tracelist":
      return <TraceListPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
    case "markdown":
      return (
        <Suspense fallback={<MarkdownPanelFallback />}>
          <MarkdownPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />
        </Suspense>
      );
    default:
      return <TimeSeriesPanel panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate} />;
  }
});
