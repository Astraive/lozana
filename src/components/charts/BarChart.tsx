import { useId, useState } from "react"
import {
  ResponsiveContainer,
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts"
import { cn } from "@/lib/cn"
import {
  ChartDataTable,
  ViewModeToggle,
  type PanelTableData,
} from "@/components/charts/ChartDataTable"

export type BarRadius = [number, number, number, number]

export interface BarChartProps {
  data: Record<string, unknown>[]
  xField: string
  yField: string
  height?: number
  color?: string
  className?: string
  radius?: BarRadius
  /** Accessible title for the chart. */
  title?: string
  /** Accessible text summary describing the chart data. */
  summary?: string
  /** When true, renders a compact Chart / Table view toggle for standalone usage. */
  enableTableToggle?: boolean
  /** Heading level used for the standalone title when enableTableToggle is true. Defaults to "h4". */
  titleAs?: "h2" | "h3" | "h4" | "h5" | "h6"
}

const CHART_TABLE_OPTIONS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const

function buildBarSummary(
  data: Record<string, unknown>[],
  xField: string,
  yField: string,
): string {
  if (data.length === 0) return "No bar chart data."
  let max = -Infinity
  let topCategory = ""
  for (const row of data) {
    const num = Number(row[yField])
    if (Number.isFinite(num) && num > max) {
      max = num
      topCategory = String(row[xField] ?? "")
    }
  }
  return Number.isFinite(max)
    ? `${data.length} categories; highest is ${topCategory || "top"} (${max}).`
    : `${data.length} categories.`
}

export function BarChart({
  data,
  xField,
  yField,
  height = 300,
  color = "var(--primary)",
  className,
  radius = [3, 3, 0, 0],
  title,
  summary,
  enableTableToggle = false,
  titleAs = "h4",
}: BarChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart")
  const TitleTag = titleAs
  const summaryId = useId()
  const chartTitle = title || "Bar chart"
  const resolvedSummary = summary ?? buildBarSummary(data, xField, yField)

  const tableData: PanelTableData = {
    caption: `${chartTitle} data table`,
    columns: [
      { key: xField, label: xField, align: "left" },
      { key: yField, label: yField, align: "right" },
    ],
    rows: data.map((row) => ({
      [xField]: String(row[xField] ?? ""),
      [yField]:
        typeof row[yField] === "number" || typeof row[yField] === "string"
          ? row[yField]
          : String(row[yField] ?? ""),
    })),
  }

  return (
    <div className={cn("w-full flex flex-col gap-2", className)}>
      {enableTableToggle && (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            {title && <TitleTag className="text-xs font-semibold text-foreground truncate">{title}</TitleTag>}
            <p className="text-[11px] font-mono text-muted-foreground truncate">{resolvedSummary}</p>
          </div>
          <ViewModeToggle
            value={viewMode}
            onChange={setViewMode}
            options={CHART_TABLE_OPTIONS}
            ariaLabel={`${chartTitle} view mode`}
          />
        </div>
      )}

      {enableTableToggle && viewMode === "table" ? (
        <ChartDataTable table={tableData} />
      ) : (
        <div
          className="w-full"
          role="img"
          aria-label={chartTitle}
          aria-describedby={summaryId}
        >
          <p id={summaryId} className="sr-only">
            {resolvedSummary}
          </p>
          <ResponsiveContainer width="100%" height={height}>
            <RechartsBarChart data={data} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--chart-grid)"
                vertical={false}
              />
              <XAxis
                dataKey={xField}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)", fontFamily: "var(--font-mono)" }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "var(--muted-foreground)", fontFamily: "var(--font-mono)" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  fontSize: "0.75rem",
                  fontFamily: "var(--font-mono)",
                  boxShadow: "0 4px 12px rgba(50, 224, 196, 0.05)",
                }}
                labelStyle={{ color: "var(--foreground)", marginBottom: 4 }}
                itemStyle={{ color: "var(--muted-foreground)" }}
                cursor={{ fill: "var(--muted)", opacity: 0.15 }}
              />
              <Bar dataKey={yField} fill={color} radius={radius} />
            </RechartsBarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
