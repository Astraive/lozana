import * as React from "react";
import { cn } from "@/lib/cn";

export interface HeatmapGridProps {
  xLabels: string[];
  yLabels: string[];
  getValue: (x: string, y: string) => number | undefined;
  minValue: number;
  maxValue: number;
  /** Fixed pixel cell size (used by standalone HeatmapChart). Omit for responsive flex cells (HeatmapPanel). */
  cellSize?: number;
  ariaLabel?: string;
  showValueLabels?: boolean;
  formatCellTitle?: (x: string, y: string, value: number | undefined) => string;
  className?: string;
}

const HEATMAP_STEPS = [
  "var(--heatmap-0)",
  "var(--heatmap-1)",
  "var(--heatmap-2)",
  "var(--heatmap-3)",
  "var(--heatmap-4)",
] as const;

export function getHeatmapStepColor(
  value: number | undefined,
  minValue: number,
  maxValue: number,
): string {
  if (value === undefined || !Number.isFinite(value)) return HEATMAP_STEPS[0];
  if (maxValue <= minValue) return value > 0 ? HEATMAP_STEPS[2] : HEATMAP_STEPS[0];
  if (value <= 0 && minValue >= 0) return HEATMAP_STEPS[0];

  const ratio = Math.max(0, Math.min(1, (value - minValue) / (maxValue - minValue)));
  if (ratio === 0) return HEATMAP_STEPS[0];
  if (ratio <= 0.25) return HEATMAP_STEPS[1];
  if (ratio <= 0.5) return HEATMAP_STEPS[2];
  if (ratio <= 0.75) return HEATMAP_STEPS[3];
  return HEATMAP_STEPS[4];
}

function getHeatmapLabelTextColor(
  value: number | undefined,
  minValue: number,
  maxValue: number,
): string {
  if (value === undefined || !Number.isFinite(value) || maxValue <= minValue) {
    return "var(--foreground)";
  }
  const ratio = Math.max(0, Math.min(1, (value - minValue) / (maxValue - minValue)));
  return ratio > 0.65 ? "#050D10" : "#FFFFFF";
}

export function HeatmapGrid({
  xLabels,
  yLabels,
  getValue,
  minValue,
  maxValue,
  cellSize,
  ariaLabel = "Heatmap grid",
  showValueLabels = false,
  formatCellTitle,
  className,
}: HeatmapGridProps) {
  const [activeCoord, setActiveCoord] = React.useState<{ row: number; col: number }>({
    row: 0,
    col: 0,
  });
  const [focusedCoord, setFocusedCoord] = React.useState<{ row: number; col: number } | null>(null);
  const [hoveredCoord, setHoveredCoord] = React.useState<{ row: number; col: number } | null>(null);
  const cellRefs = React.useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const rowCount = yLabels.length;
  const colCount = xLabels.length;
  const safeActiveRow = rowCount > 0 ? Math.min(activeCoord.row, rowCount - 1) : 0;
  const safeActiveCol = colCount > 0 ? Math.min(activeCoord.col, colCount - 1) : 0;

  const focusCell = React.useCallback(
    (row: number, col: number) => {
      if (rowCount === 0 || colCount === 0) return;
      const nextRow = Math.max(0, Math.min(rowCount - 1, row));
      const nextCol = Math.max(0, Math.min(colCount - 1, col));
      setActiveCoord({ row: nextRow, col: nextCol });
      setFocusedCoord({ row: nextRow, col: nextCol });
      cellRefs.current.get(`${nextRow}:${nextCol}`)?.focus();
    },
    [rowCount, colCount],
  );

  const handleCellKeyDown = React.useCallback(
    (row: number, col: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          focusCell(row, col + 1);
          break;
        case "ArrowLeft":
          e.preventDefault();
          focusCell(row, col - 1);
          break;
        case "ArrowDown":
          e.preventDefault();
          focusCell(row + 1, col);
          break;
        case "ArrowUp":
          e.preventDefault();
          focusCell(row - 1, col);
          break;
        case "Home":
          e.preventDefault();
          focusCell(row, 0);
          break;
        case "End":
          e.preventDefault();
          focusCell(row, colCount - 1);
          break;
        default:
          break;
      }
    },
    [focusCell, colCount],
  );

  const inspectedCoord = focusedCoord ?? hoveredCoord;
  const readoutText = React.useMemo(() => {
    if (!inspectedCoord || rowCount === 0 || colCount === 0) {
      return "Use arrow keys or hover a cell to inspect heatmap values";
    }
    const y = yLabels[inspectedCoord.row];
    const x = xLabels[inspectedCoord.col];
    if (y === undefined || x === undefined) {
      return "Use arrow keys or hover a cell to inspect heatmap values";
    }
    const value = getValue(x, y);
    const prefix = focusedCoord ? "Focused" : "Cell";
    return value === undefined
      ? `${prefix}: ${x}, ${y} — no observation`
      : `${prefix}: ${x}, ${y} — ${value}`;
  }, [inspectedCoord, focusedCoord, rowCount, colCount, yLabels, xLabels, getValue]);

  const isFixedSize = typeof cellSize === "number";
  const renderValueInside = showValueLabels || (isFixedSize && cellSize >= 28);

  return (
    <div className={cn("flex flex-col gap-2 w-full", className)}>
      <div className="overflow-x-auto">
        {isFixedSize ? (
          <div className="inline-block">
            <div className="flex">
              <div className="flex flex-col justify-end pr-2" aria-hidden="true">
                {yLabels.map((label) => (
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
                <div className="flex mb-1" aria-hidden="true">
                  {xLabels.map((label) => (
                    <div
                      key={label}
                      className="text-xs text-muted-foreground text-center font-mono truncate"
                      style={{ width: cellSize + 2 }}
                    >
                      {label}
                    </div>
                  ))}
                </div>
                <div role="grid" aria-label={ariaLabel} className="flex flex-col gap-0.5">
                  {yLabels.map((y, rowIdx) => (
                    <div key={y} role="row" className="flex gap-0.5">
                      {xLabels.map((x, colIdx) => {
                        const value = getValue(x, y);
                        const isActive = rowIdx === safeActiveRow && colIdx === safeActiveCol;
                        const isFocused =
                          focusedCoord?.row === rowIdx && focusedCoord?.col === colIdx;
                        const cellTitle = formatCellTitle
                          ? formatCellTitle(x, y, value)
                          : value === undefined
                          ? `${x}, ${y}: no observation`
                          : `${x}, ${y}: ${value}`;
                        const bgColor = getHeatmapStepColor(value, minValue, maxValue);
                        return (
                          <button
                            key={`${rowIdx}:${colIdx}`}
                            ref={(el) => {
                              cellRefs.current.set(`${rowIdx}:${colIdx}`, el);
                            }}
                            type="button"
                            role="gridcell"
                            tabIndex={isActive ? 0 : -1}
                            aria-label={cellTitle}
                            title={cellTitle}
                            onFocus={() => {
                              setActiveCoord({ row: rowIdx, col: colIdx });
                              setFocusedCoord({ row: rowIdx, col: colIdx });
                            }}
                            onBlur={() => {
                              setFocusedCoord((prev) =>
                                prev?.row === rowIdx && prev?.col === colIdx ? null : prev,
                              );
                            }}
                            onMouseEnter={() => setHoveredCoord({ row: rowIdx, col: colIdx })}
                            onMouseLeave={() => {
                              setHoveredCoord((prev) =>
                                prev?.row === rowIdx && prev?.col === colIdx ? null : prev,
                              );
                            }}
                            onKeyDown={(e) => handleCellKeyDown(rowIdx, colIdx, e)}
                            className={cn(
                              "rounded-sm flex items-center justify-center font-mono text-[10px] transition-all duration-150 focus:outline-none",
                              isFocused
                                ? "ring-2 ring-[var(--graph-focus-ring)] ring-offset-1 ring-offset-card z-10"
                                : "hover:ring-1 hover:ring-[var(--graph-focus-ring)]",
                            )}
                            style={{
                              backgroundColor: bgColor,
                              border: "1px solid var(--heatmap-border)",
                              color: getHeatmapLabelTextColor(value, minValue, maxValue),
                              width: cellSize,
                              height: cellSize,
                            }}
                          >
                            {renderValueInside && value !== undefined ? value : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div role="grid" aria-label={ariaLabel} className="flex flex-col gap-1 py-1">
            {yLabels.map((y, rowIdx) => (
              <div key={y} role="row" className="flex items-center gap-1.5 text-[10px] font-mono">
                <span
                  role="rowheader"
                  className="w-20 text-right text-muted-foreground truncate shrink-0"
                  title={y}
                >
                  {y}
                </span>
                <div className="flex-1 flex gap-1 h-6">
                  {xLabels.map((x, colIdx) => {
                    const value = getValue(x, y);
                    const isActive = rowIdx === safeActiveRow && colIdx === safeActiveCol;
                    const isFocused =
                      focusedCoord?.row === rowIdx && focusedCoord?.col === colIdx;
                    const cellTitle = formatCellTitle
                      ? formatCellTitle(x, y, value)
                      : value === undefined
                      ? `${y} at ${x}: no observation`
                      : `${y} at ${x}: ${value}`;
                    const bgColor = getHeatmapStepColor(value, minValue, maxValue);
                    return (
                      <button
                        key={`${rowIdx}:${colIdx}`}
                        ref={(el) => {
                          cellRefs.current.set(`${rowIdx}:${colIdx}`, el);
                        }}
                        type="button"
                        role="gridcell"
                        tabIndex={isActive ? 0 : -1}
                        aria-label={cellTitle}
                        title={cellTitle}
                        onFocus={() => {
                          setActiveCoord({ row: rowIdx, col: colIdx });
                          setFocusedCoord({ row: rowIdx, col: colIdx });
                        }}
                        onBlur={() => {
                          setFocusedCoord((prev) =>
                            prev?.row === rowIdx && prev?.col === colIdx ? null : prev,
                          );
                        }}
                        onMouseEnter={() => setHoveredCoord({ row: rowIdx, col: colIdx })}
                        onMouseLeave={() => {
                          setHoveredCoord((prev) =>
                            prev?.row === rowIdx && prev?.col === colIdx ? null : prev,
                          );
                        }}
                        onKeyDown={(e) => handleCellKeyDown(rowIdx, colIdx, e)}
                        className={cn(
                          "flex-1 min-w-5 h-full rounded-sm flex items-center justify-center font-mono text-[10px] transition-all focus:outline-none",
                          isFocused
                            ? "ring-2 ring-[var(--graph-focus-ring)] ring-offset-1 ring-offset-card z-10"
                            : "hover:ring-1 hover:ring-[var(--graph-focus-ring)]",
                        )}
                        style={{
                          backgroundColor: bgColor,
                          border: "1px solid var(--heatmap-border)",
                          color: getHeatmapLabelTextColor(value, minValue, maxValue),
                        }}
                      >
                        {renderValueInside && value !== undefined ? value : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Always-accessible docked readout bar */}
      <div
        role="status"
        aria-live="polite"
        className="px-2.5 py-1.5 rounded-md bg-background/70 border border-border text-[11px] font-mono text-foreground flex items-center justify-between"
      >
        <span className="truncate">{readoutText}</span>
      </div>
    </div>
  );
}
