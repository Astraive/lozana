import { firstFiniteValue } from "@/lib/panel-math";
import { getEventError, getServiceName } from "@/lib/events/normalize";
import { PanelWrapper, type PanelTableData } from "./PanelWrapper";
import { BarChart } from "@/components/charts/BarChart";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

interface BarPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

function extractBarRows(data: QueryResult | undefined) {
  const rows = data?.rows ?? [];
  return rows
    .flatMap((r) => {
      const keys = Object.keys(r);
      const singleField = keys.length === 1 ? keys[0] : undefined;
      const nameKey =
        keys.find(
          (k) =>
            k === "service" ||
            k === "route" ||
            k === "level" ||
            k === "status_code" ||
            k === "error.type" ||
            k === "error_type",
        ) || keys[0];
      const valKey =
        keys.find(
          (k) =>
            k !== nameKey &&
            (k.includes("count") ||
              k.includes("duration") ||
              k.includes("p95") ||
              k.includes("avg")),
        ) ||
        keys.find((k) => k !== nameKey) ||
        singleField;
      const value = valKey ? firstFiniteValue(r, [valKey]) : undefined;
      const rawLabel =
        nameKey === "service"
          ? getServiceName(r[nameKey], "Item")
          : nameKey === "error"
            ? getEventError(r)?.type ?? "Item"
            : String(r[nameKey] ?? getEventError(r)?.type ?? "Item");
      const name = singleField ? singleField : rawLabel;
      return value === undefined ? [] : [{ name, value }];
    })
    .slice(0, 15);
}

export function BarPanel({ panel, onEdit, onDelete, onDuplicate }: BarPanelProps) {
  const buildSummary = (data: QueryResult | undefined): string | undefined => {
    const chartData = extractBarRows(data);
    if (chartData.length === 0) return undefined;
    const top = chartData.reduce((best, item) => (item.value > best.value ? item : best), chartData[0]);
    return `${chartData.length} items; highest ${top.name} (${top.value})`;
  };

  const buildTable = (data: QueryResult | undefined): PanelTableData | null => {
    const chartData = extractBarRows(data);
    if (chartData.length === 0) return null;
    return {
      caption: `${panel.title} bar chart data`,
      columns: [
        { key: "name", label: "Category", align: "left" },
        { key: "value", label: "Value", align: "right" },
      ],
      rows: chartData.map((row) => ({ name: row.name, value: row.value })),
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
              No data for bar chart.
            </div>
          );
        }

        const chartData = extractBarRows(data);

        if (chartData.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No numeric data for bar chart.
            </div>
          );
        }

        return (
          <div className="flex-1 min-h-[160px] w-full">
            <BarChart
              data={chartData}
              xField="name"
              yField="value"
              title={panel.title}
              summary={buildSummary(data)}
              color={panel.visualization?.color}
            />
          </div>
        );
      }}
    </PanelWrapper>
  );
}
