import * as React from "react"
import { cn } from "@/lib/cn"
import {
  getHeatmapValueRange,
  isFiniteHeatmapPoint,
  MAX_HEATMAP_AXIS_LABELS,
} from "@/lib/panel-math"
import { HeatmapGrid } from "@/components/charts/HeatmapGrid"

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

  const renderedXLabels = React.useMemo(
    () => xLabels.slice(0, MAX_HEATMAP_AXIS_LABELS),
    [xLabels]
  )
  const renderedYLabels = React.useMemo(
    () => yLabels.slice(0, MAX_HEATMAP_AXIS_LABELS),
    [yLabels]
  )
  const isTruncated =
    xLabels.length > MAX_HEATMAP_AXIS_LABELS || yLabels.length > MAX_HEATMAP_AXIS_LABELS

  const valueRange = React.useMemo(() => getHeatmapValueRange(validData), [validData])

  // Nested Map<y, Map<x, value>> avoids delimiter collisions and per-cell JSON.stringify overhead.
  const dataMap = React.useMemo(() => {
    const map = new Map<string, Map<string, number>>()
    for (const d of validData) {
      let row = map.get(d.y)
      if (!row) {
        row = new Map<string, number>()
        map.set(d.y, row)
      }
      row.set(d.x, d.value)
    }
    return map
  }, [validData])

  const getValue = React.useCallback(
    (x: string, y: string) => dataMap.get(y)?.get(x) ?? 0,
    [dataMap],
  )

  return (
    <div className={cn("inline-block max-w-full", className)}>
      <HeatmapGrid
        xLabels={renderedXLabels}
        yLabels={renderedYLabels}
        getValue={getValue}
        minValue={valueRange.min}
        maxValue={valueRange.max}
        cellSize={cellSize}
        ariaLabel={title}
        showValueLabels={showValueLabels}
        formatCellTitle={(x, y, value) => `${x}, ${y}: ${value ?? 0}`}
      />
      {isTruncated && (
        <p className="mt-2 text-[10px] text-muted-foreground font-mono">
          Showing {renderedXLabels.length} of {xLabels.length} X labels and {renderedYLabels.length} of {yLabels.length} Y labels (capped at {MAX_HEATMAP_AXIS_LABELS} per axis).
        </p>
      )}
    </div>
  )
}
