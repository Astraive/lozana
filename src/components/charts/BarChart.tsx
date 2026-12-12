import { memo } from "react"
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

export type BarRadius = [number, number, number, number]

export interface BarChartProps {
  data: Record<string, unknown>[]
  xField: string
  yField: string
  height?: number
  color?: string
  className?: string
  radius?: BarRadius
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
  height = 300,
  color = "var(--primary)",
  className,
  radius = DEFAULT_BAR_RADIUS,
}: BarChartProps) {
  return (
    <div className={cn("w-full", className)}>
      <ResponsiveContainer width="100%" height={height}>
        <RechartsBarChart data={data} margin={CHART_MARGIN}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border)"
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
          <Bar dataKey={yField} fill={color} radius={radius} isAnimationActive={false} />
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  )
})
