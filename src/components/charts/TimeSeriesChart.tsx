import type { ComponentProps } from "react";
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

interface TimeSeriesChartProps {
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

export function TimeSeriesChart({
  data,
  xField,
  yField,
  height = 300,
  color = "var(--primary)",
  chartType = "line",
  className,
  gridVertical = true,
  tooltipCursor,
}: TimeSeriesChartProps) {
  const ChartComponent = chartType === "area" ? RechartsAreaChart : RechartsLineChart
  return (
    <div className={cn("w-full", className)}>
      <ResponsiveContainer width="100%" height={height}>
        <ChartComponent data={data} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border)"
            vertical={gridVertical}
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
              activeDot={{ r: 4, fill: color, stroke: "var(--background)", strokeWidth: 2 }}
            />
          ) : (
            <Line
              type="monotone"
              dataKey={yField}
              stroke={color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: color, stroke: "var(--background)", strokeWidth: 2 }}
            />
          )}
        </ChartComponent>
      </ResponsiveContainer>
    </div>
  )
}
