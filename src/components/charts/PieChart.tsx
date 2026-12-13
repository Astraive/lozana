import { useId, useState } from "react"
import {
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
} from "recharts"
import { cn } from "@/lib/cn"
import {
  ChartDataTable,
  ViewModeToggle,
  type PanelTableData,
} from "@/components/charts/ChartDataTable"

interface PieChartDataPoint {
  name: string
  value: number
  color?: string
}

export interface PieChartProps {
  data: PieChartDataPoint[]
  height?: number
  innerRadius?: number
  outerRadius?: number
  className?: string
  /** Accessible title for the chart. */
  title?: string
  /** Accessible text summary describing the chart data. */
  summary?: string
  /** When true, renders a compact Chart / Table view toggle for standalone usage. */
  enableTableToggle?: boolean
  /** Heading level used for the standalone title when enableTableToggle is true. Defaults to "h4". */
  titleAs?: "h2" | "h3" | "h4" | "h5" | "h6"
}

const DEFAULT_COLORS = [
  "var(--primary)",
  "var(--accent)",
  "#06b6d4",
  "#f97316",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#eab308",
  "#ef4444",
  "#6366f1",
]

const CHART_TABLE_OPTIONS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const

function buildPieSummary(data: PieChartDataPoint[]): string {
  if (data.length === 0) return "No distribution data."
  const total = data.reduce((sum, d) => sum + (Number.isFinite(d.value) ? d.value : 0), 0)
  if (total <= 0) return `${data.length} slices.`
  const parts = data.slice(0, 4).map((d) => `${d.name} ${Math.round((d.value / total) * 100)}%`)
  return `${data.length} categories (${total} total): ${parts.join(", ")}.`
}

function renderSlicePattern(patternId: string, baseColor: string, index: number) {
  const overlay = "rgba(255, 255, 255, 0.28)"
  switch (index % 8) {
    case 0:
      // Solid with subtle top-left diagonal highlight
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill={baseColor} />
        </pattern>
      )
    case 1:
      // Diagonal stripes
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill={baseColor} />
          <line x1="0" y1="0" x2="0" y2="8" stroke={overlay} strokeWidth="2" />
        </pattern>
      )
    case 2:
      // Dots
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill={baseColor} />
          <circle cx="4" cy="4" r="1.5" fill={overlay} />
        </pattern>
      )
    case 3:
      // Horizontal lines
      return (
        <pattern key={patternId} id={patternId} width="8" height="6" patternUnits="userSpaceOnUse">
          <rect width="8" height="6" fill={baseColor} />
          <line x1="0" y1="3" x2="8" y2="3" stroke={overlay} strokeWidth="1.5" />
        </pattern>
      )
    case 4:
      // Reverse diagonal stripes
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <rect width="8" height="8" fill={baseColor} />
          <line x1="0" y1="0" x2="0" y2="8" stroke={overlay} strokeWidth="2" />
        </pattern>
      )
    case 5:
      // Crosshatch
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill={baseColor} />
          <path d="M 0 0 L 8 8 M 8 0 L 0 8" stroke={overlay} strokeWidth="1.2" />
        </pattern>
      )
    case 6:
      // Vertical lines
      return (
        <pattern key={patternId} id={patternId} width="6" height="8" patternUnits="userSpaceOnUse">
          <rect width="6" height="8" fill={baseColor} />
          <line x1="3" y1="0" x2="3" y2="8" stroke={overlay} strokeWidth="1.5" />
        </pattern>
      )
    default:
      // Grid squares
      return (
        <pattern key={patternId} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill={baseColor} />
          <path d="M 8 0 L 0 0 0 8" fill="none" stroke={overlay} strokeWidth="1.2" />
        </pattern>
      )
  }
}

export function PieChart({
  data,
  height = 300,
  innerRadius = 0,
  outerRadius,
  className,
  title,
  summary,
  enableTableToggle = false,
  titleAs = "h4",
}: PieChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart")
  const TitleTag = titleAs
  const rawId = useId()
  const safePrefix = rawId.replace(/[^a-zA-Z0-9_-]/g, "")
  const summaryId = `${safePrefix}-summary`

  const slices = data.slice(0, 8)
  const total = slices.reduce((sum, item) => sum + (Number.isFinite(item.value) ? item.value : 0), 0)
  const effectiveOuterRadius = outerRadius ?? Math.min(height / 2 - 28, 110)
  const chartTitle = title || "Distribution pie chart"
  const resolvedSummary = summary ?? buildPieSummary(slices)

  const tableData: PanelTableData = {
    caption: `${chartTitle} data table`,
    columns: [
      { key: "name", label: "Category", align: "left" },
      { key: "value", label: "Count", align: "right" },
      { key: "share", label: "Share", align: "right" },
    ],
    rows: slices.map((entry) => ({
      name: entry.name,
      value: entry.value,
      share: total > 0 ? `${Math.round((entry.value / total) * 100)}%` : "0%",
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
            <RechartsPieChart>
              <defs>
                {slices.map((entry, index) => {
                  const baseColor = entry.color ?? DEFAULT_COLORS[index % DEFAULT_COLORS.length]
                  const patternId = `${safePrefix}-slice-${index}`
                  return renderSlicePattern(patternId, baseColor, index)
                })}
              </defs>
              <Pie
                data={slices}
                cx="50%"
                cy="50%"
                innerRadius={innerRadius}
                outerRadius={effectiveOuterRadius}
                paddingAngle={2}
                dataKey="value"
                nameKey="name"
                label={({ percent }) =>
                  typeof percent === "number" && percent >= 0.04
                    ? `${Math.round(percent * 100)}%`
                    : ""
                }
                labelLine={false}
              >
                {slices.map((_, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={`url(#${safePrefix}-slice-${index})`}
                    stroke="var(--background)"
                    strokeWidth={2}
                  />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  fontSize: "0.75rem",
                  fontFamily: "var(--font-mono)",
                  boxShadow: "0 4px 12px rgba(50, 224, 196, 0.05)",
                }}
              />
              <Legend
                verticalAlign="bottom"
                height={36}
                formatter={(value: string) => {
                  const item = slices.find((s) => s.name === value)
                  const pct =
                    item && total > 0 ? ` (${Math.round((item.value / total) * 100)}%)` : ""
                  return (
                    <span
                      style={{
                        color: "var(--muted-foreground)",
                        fontSize: "0.75rem",
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      {value}
                      {pct}
                    </span>
                  )
                }}
              />
            </RechartsPieChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
