import { memo, type ComponentProps } from "react";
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
}: TimeSeriesChartProps) {
  const ChartComponent = chartType === "area" ? RechartsAreaChart : RechartsLineChart
  const activeDot =
    color === DEFAULT_COLOR
      ? DEFAULT_ACTIVE_DOT
      : { r: 4, fill: color, stroke: "var(--background)", strokeWidth: 2 }

  return (
    <div className={cn("w-full", className)}>
      <ResponsiveContainer width="100%" height={height}>
        <ChartComponent data={data} margin={CHART_MARGIN}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border)"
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
