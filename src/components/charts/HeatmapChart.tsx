import * as React from "react"
import { cn } from "@/lib/cn"
import {
  getHeatmapValueRange,
  isFiniteHeatmapPoint,
  MAX_HEATMAP_AXIS_LABELS,
} from "@/lib/panel-math"

type RgbTuple = readonly [number, number, number]

const DEFAULT_COLOR_SCALE: [string, string] = ["#081417", "#6F00FF"]

interface HeatmapDataPoint {
  x: string
  y: string
  value: number
}

interface HeatmapChartProps {
  data: HeatmapDataPoint[]
  colorScale?: [string, string]
  className?: string
  cellSize?: number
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

function parseHex(hex: string): RgbTuple {
  const h = hex.replace("#", "")
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
  ]
}

function interpolateRgb(minRgb: RgbTuple, maxRgb: RgbTuple, ratio: number): string {
  const r = Math.round(minRgb[0] + (maxRgb[0] - minRgb[0]) * ratio)
  const g = Math.round(minRgb[1] + (maxRgb[1] - minRgb[1]) * ratio)
  const b = Math.round(minRgb[2] + (maxRgb[2] - minRgb[2]) * ratio)
  return `rgb(${r}, ${g}, ${b})`
}

export function HeatmapChart({
  data,
  colorScale = DEFAULT_COLOR_SCALE,
  className,
  cellSize = 16,
}: HeatmapChartProps) {
  const [minColor, maxColor] = colorScale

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

  const parsedColors = React.useMemo(
    () => [parseHex(minColor), parseHex(maxColor)] as const,
    [minColor, maxColor]
  )

  const getColor = (value: number) => {
    if (valueRange.max === valueRange.min) return minColor
    const ratio = (value - valueRange.min) / (valueRange.max - valueRange.min)
    return interpolateRgb(parsedColors[0], parsedColors[1], ratio)
  }

  return (
    <div className={cn("inline-block", className)}>
      <div className="flex">
        <div className="flex flex-col justify-end pr-2">
          {renderedYLabels.map((label) => (
            <div
              key={label}
              className="flex items-center justify-end text-xs text-muted-foreground font-mono"
              style={{ height: cellSize + 2, marginRight: 4 }}
            >
              {label}
            </div>
          ))}
        </div>
        <div>
          <div className="flex mb-1">
            {renderedXLabels.map((label) => (
              <div
                key={label}
                className="text-xs text-muted-foreground text-center font-mono"
                style={{ width: cellSize + 2 }}
              >
                {label}
              </div>
            ))}
          </div>
          <div
            className="grid gap-px"
            style={{
              gridTemplateColumns: `repeat(${renderedXLabels.length}, ${cellSize}px)`,
              gridTemplateRows: `repeat(${renderedYLabels.length}, ${cellSize}px)`,
            }}
          >
            {renderedYLabels.map((y, yIndex) => {
              const row = dataMap.get(y)
              return renderedXLabels.map((x, xIndex) => {
                const value = row?.get(x) ?? 0
                return (
                  <div
                    key={`${yIndex}:${xIndex}`}
                    className="rounded-sm cursor-default hover:ring-1 hover:ring-primary hover:ring-offset-1 hover:ring-offset-background"
                    style={{
                      backgroundColor: getColor(value),
                      width: cellSize,
                      height: cellSize,
                    }}
                    title={`${x}, ${y}: ${value}`}
                  />
                )
              })
            })}
          </div>
        </div>
      </div>
      {isTruncated && (
        <p className="mt-2 text-[10px] text-muted-foreground font-mono">
          Showing {renderedXLabels.length} of {xLabels.length} X labels and {renderedYLabels.length} of {yLabels.length} Y labels (capped at {MAX_HEATMAP_AXIS_LABELS} per axis).
        </p>
      )}
    </div>
  )
}
