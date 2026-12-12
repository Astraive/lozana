import * as React from "react"
import { cn } from "@/lib/cn"
import { getHeatmapValueRange, isFiniteHeatmapPoint } from "@/lib/panel-math"
import { HeatmapGrid } from "@/components/charts/HeatmapGrid"

// A delimiter-free, unambiguous key for an (x, y) cell. Using a plain
// `${x}:${y}` concatenation collides whenever a label contains the delimiter
// (e.g. x="a:b",y="c" and x="a",y="b:c" both produce "a:b:c").
const cellKey = (x: string, y: string) => JSON.stringify([x, y])

interface HeatmapDataPoint {
  x: string
  y: string
  value: number
}

export interface HeatmapChartProps {
  data: HeatmapDataPoint[]
  colorScale?: [string, string]
  className?: string
  cellSize?: number
  title?: string
  showValueLabels?: boolean
}

/**
 * Compute the value range with an iterative reduction instead of spreading the
 * values into Math.min/Math.max. Spreading passes every element as a function
 * argument and throws RangeError for large datasets. Empty data yields a
 * finite, degenerate range so callers never see Infinity/-Infinity.
 */
export function computeValueRange(data: readonly HeatmapDataPoint[]): { min: number; max: number } {
  if (data.length === 0) return { min: 0, max: 0 }

  let min = data[0].value
  let max = data[0].value
  for (let i = 1; i < data.length; i++) {
    const value = data[i].value
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return { min, max }
}

export function HeatmapChart({
  data,
  className,
  cellSize = 24,
  title = "Heatmap chart",
  showValueLabels = false,
}: HeatmapChartProps) {
  // Drop malformed points so one bad row cannot blank the chart or produce NaN colors.
  const validData = React.useMemo(() => data.filter(isFiniteHeatmapPoint), [data])
  const xLabels = React.useMemo(() => [...new Set(validData.map((d) => d.x))], [validData])
  const yLabels = React.useMemo(() => [...new Set(validData.map((d) => d.y))], [validData])

  const valueRange = React.useMemo(() => getHeatmapValueRange(validData), [validData])

  const dataMap = React.useMemo(() => {
    const map = new Map<string, number>()
    validData.forEach((d) => map.set(cellKey(d.x, d.y), d.value))
    return map
  }, [validData])

  const getValue = React.useCallback(
    (x: string, y: string) => dataMap.get(cellKey(x, y)) ?? 0,
    [dataMap],
  )

  return (
    <div className={cn("inline-block max-w-full", className)}>
      <HeatmapGrid
        xLabels={xLabels}
        yLabels={yLabels}
        getValue={getValue}
        minValue={valueRange.min}
        maxValue={valueRange.max}
        cellSize={cellSize}
        ariaLabel={title}
        showValueLabels={showValueLabels}
        formatCellTitle={(x, y, value) => `${x}, ${y}: ${value ?? 0}`}
      />
    </div>
  )
}
