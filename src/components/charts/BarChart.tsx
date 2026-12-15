import { memo, useId, useState } from "react"
import {
  ResponsiveContainer,
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from "recharts"
import { cn } from "@/lib/cn"
import { getSeriesColor, type ChartSeriesDescriptor } from "@/lib/explore-schema"
import {
  ChartDataTable,
  ViewModeToggle,
  type PanelTableData,
} from "@/components/charts/ChartDataTable"

export type BarRadius = [number, number, number, number]

export interface BarChartProps {
  data: Record<string, unknown>[]
  xField: string
  yField?: string
  series?: ChartSeriesDescriptor[]
  showLegend?: boolean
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
  resolvedSeries: ChartSeriesDescriptor[],
): string {
  if (data.length === 0) return "No bar chart data."
  const primaryKey = resolvedSeries[0]?.key
  if (!primaryKey) return `${data.length} categories.`
  let max = -Infinity
  let topCategory = ""
  for (const row of data) {
    const num = Number(row[primaryKey])
    if (Number.isFinite(num) && num > max) {
      max = num
      topCategory = String(row[xField] ?? "")
    }
  }
  return Number.isFinite(max)
    ? `${data.length} categories; highest is ${topCategory || "top"} (${max}).`
    : `${data.length} categories.`
}

const DEFAULT_BAR_RADIUS: BarRadius = [3, 3, 0, 0]
const CHART_MARGIN = { top: 5, right: 10, left: 10, bottom: 5 } as const
const AXIS_TICK = {
  fontSize: 11,
  fill: "var(--muted-foreground)",
  fontFamily: "var(--font-mono)",
} as const
const TOOLTIP_CONTENT_STYLE = {
  backgroundColor: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius)",
  fontSize: "0.75rem",
  fontFamily: "var(--font-mono)",
  boxShadow: "0 4px 12px rgba(50, 224, 196, 0.05)",
} as const
const TOOLTIP_LABEL_STYLE = { color: "var(--foreground)", marginBottom: 4 } as const
const TOOLTIP_ITEM_STYLE = { color: "var(--muted-foreground)" } as const
const TOOLTIP_CURSOR = { fill: "var(--muted)", opacity: 0.15 } as const

export const BarChart = memo(function BarChart({
  data,
  xField,
  yField,
  series,
  showLegend,
  height = 300,
  color = "var(--primary)",
  className,
  radius = DEFAULT_BAR_RADIUS,
  title,
  summary,
  enableTableToggle = false,
  titleAs = "h4",
}: BarChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart")
  const TitleTag = titleAs
  const summaryId = useId()
  const resolvedSeries: ChartSeriesDescriptor[] =
    series && series.length > 0
      ? series
      : yField
        ? [{ key: yField, label: yField, color }]
        : []
  const shouldShowLegend = showLegend ?? resolvedSeries.length > 1
  const chartTitle = title || "Bar chart"
  const resolvedSummary = summary ?? buildBarSummary(data, xField, resolvedSeries)

  const tableData: PanelTableData = {
    caption: `${chartTitle} data table`,
    columns: [
      { key: xField, label: xField, align: "left" },
      ...resolvedSeries.map((entry) => ({
        key: entry.key,
        label: entry.label || entry.key,
        align: "right" as const,
      })),
    ],
    rows: data.map((row) => {
      const mapped: Record<string, string | number> = {
        [xField]: String(row[xField] ?? ""),
      }
      for (const entry of resolvedSeries) {
        const val = row[entry.key]
        mapped[entry.key] =
          typeof val === "number" || typeof val === "string"
            ? val
            : String(val ?? "")
      }
      return mapped
    }),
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
            <RechartsBarChart data={data} margin={CHART_MARGIN}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--chart-grid)"
                vertical={false}
              />
              <XAxis
                dataKey={xField}
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={TOOLTIP_CONTENT_STYLE}
                labelStyle={TOOLTIP_LABEL_STYLE}
                itemStyle={TOOLTIP_ITEM_STYLE}
                cursor={TOOLTIP_CURSOR}
              />
              {shouldShowLegend && (
                <Legend
                  verticalAlign="bottom"
                  height={32}
                  iconType="circle"
                  iconSize={8}
                  formatter={(value: string) => (
                    <span
                      style={{
                        color: "var(--muted-foreground)",
                        fontSize: "0.75rem",
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      {value}
                    </span>
                  )}
                />
              )}
              {resolvedSeries.map((entry, index) => (
                <Bar
                  key={entry.key}
                  dataKey={entry.key}
                  name={entry.label || entry.key}
                  fill={entry.color ?? getSeriesColor(index)}
                  radius={radius}
                  isAnimationActive={false}
                />
              ))}
            </RechartsBarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
})
