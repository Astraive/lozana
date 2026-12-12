import { firstFiniteValue } from "@/lib/panel-math";
import { PanelWrapper, type PanelTableData } from "./PanelWrapper";
import { PieChart } from "@/components/charts/PieChart";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

interface PiePanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

function extractPieRows(data: QueryResult | undefined) {
  const rows = data?.rows ?? [];
  return rows
    .flatMap((r) => {
      const keys = Object.keys(r);
      const singleField = keys.length === 1 ? keys[0] : undefined;
      const nameKey =
        keys.find(
          (k) =>
            k === "service" ||
            k === "level" ||
            k === "kind" ||
            k === "outcome" ||
            k === "status_code",
        ) || keys[0];
      const valKey =
        keys.find((k) => k !== nameKey && (k.includes("count") || k.includes("val"))) ||
        keys.find((k) => k !== nameKey) ||
        singleField;
      const value = valKey ? firstFiniteValue(r, [valKey]) : undefined;
      const name = singleField ? singleField : String(r[nameKey] ?? "Category");
      return value === undefined ? [] : [{ name, value }];
    })
    .slice(0, 8);
}

export function PiePanel({ panel, onEdit, onDelete, onDuplicate }: PiePanelProps) {
  const buildSummary = (data: QueryResult | undefined): string | undefined => {
    const chartData = extractPieRows(data);
    if (chartData.length === 0) return undefined;
    const total = chartData.reduce((sum, item) => sum + item.value, 0);
    return `${total} total across ${chartData.length} categories`;
  };

  const buildTable = (data: QueryResult | undefined): PanelTableData | null => {
    const chartData = extractPieRows(data);
    if (chartData.length === 0) return null;
    const total = chartData.reduce((sum, item) => sum + item.value, 0);
    return {
      caption: `${panel.title} distribution data`,
      columns: [
        { key: "name", label: "Category", align: "left" },
        { key: "value", label: "Count", align: "right" },
        { key: "share", label: "Share", align: "right" },
      ],
      rows: chartData.map((item) => ({
        name: item.name,
        value: item.value,
        share: total > 0 ? `${Math.round((item.value / total) * 100)}%` : "0%",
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

        const rows = data?.rows ?? [];
        if (rows.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No data for distribution chart.
            </div>
          );
        }

        const chartData = extractPieRows(data);

        if (chartData.length === 0) {
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No numeric data for distribution chart.
            </div>
          );
        }

        return (
          <div className="flex-1 min-h-[160px] w-full">
            <PieChart
              data={chartData}
              title={panel.title}
              summary={buildSummary(data)}
            />
          </div>
        );
      }}
    </PanelWrapper>
  );
}
