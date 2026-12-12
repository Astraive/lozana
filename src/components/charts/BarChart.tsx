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
}

export function BarChart({
  data,
  xField,
  yField,
  series,
  showLegend,
  height = 300,
  color = "var(--primary)",
  className,
  radius = [3, 3, 0, 0],
}: BarChartProps) {
  const resolvedSeries: ChartSeriesDescriptor[] =
    series && series.length > 0
      ? series
      : yField
        ? [{ key: yField, label: yField, color }]
        : []
  const shouldShowLegend = showLegend ?? resolvedSeries.length > 1

  return (
    <div className={cn("w-full", className)}>
      <ResponsiveContainer width="100%" height={height}>
        <RechartsBarChart data={data} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border)"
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
            />
          ))}
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  )
}
