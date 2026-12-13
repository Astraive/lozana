import { memo, useState, type ComponentProps } from "react";
import {
  ResponsiveContainer,
  LineChart as RechartsLineChart,
  AreaChart as RechartsAreaChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts"
import { cn } from "@/lib/cn"
import {
  ChartDataTable,
  ViewModeToggle,
  type PanelTableData,
} from "@/components/charts/ChartDataTable"

type TooltipCursor = ComponentProps<typeof Tooltip>["cursor"]

export interface TimeSeriesChartProps {
  data: Record<string, unknown>[]
  xField: string
  yField: string
  height?: number
  color?: string
  chartType?: "line" | "area"
  className?: string
  /** Draw vertical CartesianGrid lines. Defaults to true. */
  gridVertical?: boolean
  /** Optional tooltip cursor styling (Recharts `Tooltip.cursor`). */
  tooltipCursor?: TooltipCursor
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

function buildTimeSeriesSummary(
  data: Record<string, unknown>[],
  xField: string,
  yField: string,
): string {
  if (data.length === 0) return "No time-series data points."
  let min = Infinity
  let max = -Infinity
  let maxLabel = ""
  for (const row of data) {
    const num = Number(row[yField])
    if (Number.isFinite(num)) {
      if (num < min) min = num
      if (num > max) {
        max = num
        maxLabel = String(row[xField] ?? "")
      }
    }
  }
  if (!Number.isFinite(max)) return `${data.length} data points.`
  return `${data.length} points, min ${min}, peak ${max}${maxLabel ? ` at ${maxLabel}` : ""}.`
}

function buildTimeSeriesTable(
  data: Record<string, unknown>[],
  xField: string,
  yField: string,
  title: string,
): PanelTableData {
  return {
    caption: `${title} data table`,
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
}

function TimeSeriesChartWithToggle(props: TimeSeriesChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart")
  const TitleTag = props.titleAs ?? "h4"
  const chartTitle = props.title || "Time series chart"
  const resolvedSummary =
    props.summary ?? buildTimeSeriesSummary(props.data, props.xField, props.yField)
  const tableData = buildTimeSeriesTable(props.data, props.xField, props.yField, chartTitle)

  return (
    <div className={cn("w-full flex flex-col gap-2", props.className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {props.title && (
            <TitleTag className="text-xs font-semibold text-foreground truncate">{props.title}</TitleTag>
          )}
          <p className="text-[11px] font-mono text-muted-foreground truncate">{resolvedSummary}</p>
        </div>
        <ViewModeToggle
          value={viewMode}
          onChange={setViewMode}
          options={CHART_TABLE_OPTIONS}
          ariaLabel={`${chartTitle} view mode`}
        />
      </div>

      {viewMode === "table" ? (
        <ChartDataTable table={tableData} />
      ) : (
        <TimeSeriesChart {...props} enableTableToggle={false} className={undefined} />
      )}
    </div>
  )
}

const DEFAULT_COLOR = "var(--primary)"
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
const DEFAULT_ACTIVE_DOT = {
  r: 4,
  fill: DEFAULT_COLOR,
  stroke: "var(--background)",
  strokeWidth: 2,
} as const

export const TimeSeriesChart = memo(function TimeSeriesChart({
  data,
  xField,
  yField,
  height = 300,
  color = DEFAULT_COLOR,
  chartType = "line",
  className,
  gridVertical = true,
  tooltipCursor,
  title,
  summary,
  enableTableToggle = false,
  titleAs = "h4",
}: TimeSeriesChartProps) {
  if (enableTableToggle) {
    return (
      <TimeSeriesChartWithToggle
        data={data}
        xField={xField}
        yField={yField}
        height={height}
        color={color}
        chartType={chartType}
        className={className}
        gridVertical={gridVertical}
        tooltipCursor={tooltipCursor}
        title={title}
        summary={summary}
        enableTableToggle
        titleAs={titleAs}
      />
    )
  }

  const ChartComponent = chartType === "area" ? RechartsAreaChart : RechartsLineChart
  const activeDot =
    color === DEFAULT_COLOR
      ? DEFAULT_ACTIVE_DOT
      : { r: 4, fill: color, stroke: "var(--background)", strokeWidth: 2 }
  const chartTitle = title || "Time series chart"
  const resolvedSummary = summary ?? buildTimeSeriesSummary(data, xField, yField)
  const summaryId = `ts-summary-${chartTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${xField}-${yField}`

  return (
    <div
      className={cn("w-full", className)}
      role="img"
      aria-label={chartTitle}
      aria-describedby={summaryId}
    >
      <p id={summaryId} className="sr-only">
        {resolvedSummary}
      </p>
      <ResponsiveContainer width="100%" height={height}>
        <ChartComponent data={data} margin={CHART_MARGIN}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--chart-grid)"
            vertical={gridVertical}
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
            cursor={tooltipCursor}
          />
          {chartType === "area" ? (
            <Area
              type="monotone"
              dataKey={yField}
              stroke={color}
              strokeWidth={2}
              fill={color}
              fillOpacity={0.2}
              dot={false}
              activeDot={activeDot}
              isAnimationActive={false}
            />
          ) : (
            <Line
              type="monotone"
              dataKey={yField}
              stroke={color}
              strokeWidth={2}
              dot={false}
              activeDot={activeDot}
              isAnimationActive={false}
            />
          )}
        </ChartComponent>
      </ResponsiveContainer>
    </div>
  )
})
