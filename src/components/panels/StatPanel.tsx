import { CheckCircle2, AlertTriangle, AlertOctagon } from "lucide-react";
import { PanelWrapper } from "./PanelWrapper";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";
import { resolveStatTargetKey, sparklineValue } from "@/lib/stat-panel-values";
import { resolveThresholdStatus, type ThresholdSeverity } from "@/lib/threshold-status";

export { resolveStatTargetKey, sparklineValue } from "@/lib/stat-panel-values";

interface StatPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

function ThresholdIcon({ severity }: { severity: ThresholdSeverity }) {
  switch (severity) {
    case "critical":
      return <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case "warning":
      return <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    default:
      return <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />;
  }
}

function buildSparklineAriaLabel(values: number[]): string {
  if (values.length === 0) return "Sparkline trend unavailable";
  const first = values[0];
  const last = values[values.length - 1];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const direction = last > first ? "increasing" : last < first ? "decreasing" : "steady";
  return `Sparkline trend across ${values.length} points from ${first} to ${last}, min ${min}, max ${max} (${direction})`;
}

function formatStatValue(val: number | string): { formatted: string; numVal: number; isNumeric: boolean } {
  const numVal = Number(val);
  const isNumeric = !isNaN(numVal);
  const formatted = isNumeric
    ? numVal >= 1_000_000
      ? `${(numVal / 1_000_000).toFixed(1)}M`
      : numVal >= 1_000
      ? `${(numVal / 1_000).toFixed(1)}k`
      : numVal.toFixed(numVal % 1 === 0 ? 0 : 2)
    : String(val);
  return { formatted, numVal, isNumeric };
}

export function StatPanel({ panel, onEdit, onDelete, onDuplicate }: StatPanelProps) {
  const defaultColor = panel.visualization?.color || "#3b82f6";
  const unit = panel.visualization?.unit;
  const unitSuffix = unit && unit !== "none" && unit !== "count" ? ` ${unit}` : "";

  const buildSummary = (data: QueryResult | undefined): string | undefined => {
    const rows = data?.rows ?? [];
    if (rows.length === 0) return undefined;
    const firstRow = rows[0];
    const targetKey = resolveStatTargetKey(firstRow);
    const val = firstRow[targetKey] as number | string;
    const { formatted, numVal, isNumeric } = formatStatValue(val);
    const status = isNumeric
      ? resolveThresholdStatus(numVal, panel.visualization?.thresholds, defaultColor)
      : null;
    return `${formatted}${unitSuffix}${status ? ` • ${status.label}` : ""}`;
  };

  return (
    <PanelWrapper
      panel={panel}
      onEdit={onEdit}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      summary={buildSummary}
    >
      {(data, isLoading) => {
        if (isLoading) {
          return (
            <div className="flex-1 flex items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          );
        }

        const rows = data?.rows ?? [];
        let val: number | string = "0";
        let targetKey = "";

        if (rows.length > 0) {
          const firstRow = rows[0];
          // Find first numeric or count field (same column drives the sparkline).
          targetKey = resolveStatTargetKey(firstRow);
          val = firstRow[targetKey] as number | string;
        }

        const { formatted, numVal, isNumeric } = formatStatValue(val);

        const thresholdStatus = isNumeric
          ? resolveThresholdStatus(numVal, panel.visualization?.thresholds, defaultColor)
          : null;
        const valueColor = thresholdStatus?.color ?? defaultColor;

        const sparklinePoints =
          panel.visualization?.sparkline && rows.length > 1
            ? rows.slice(0, 20).map((r) => sparklineValue(r, targetKey))
            : [];

        return (
          <div className="flex-1 flex flex-col justify-center items-center py-2 relative gap-2">
            <div className="text-center space-y-1.5">
              <div
                className="text-3xl sm:text-4xl font-extrabold tracking-tight font-mono transition-colors"
                style={{ color: valueColor }}
              >
                {formatted}
                <span className="text-sm font-normal text-muted-foreground ml-1">{unitSuffix}</span>
              </div>

              {thresholdStatus && (
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-mono font-medium"
                  style={{
                    color: thresholdStatus.color,
                    borderColor: thresholdStatus.color,
                  }}
                >
                  <ThresholdIcon severity={thresholdStatus.severity} />
                  <span>{thresholdStatus.label}</span>
                </div>
              )}
            </div>

            {sparklinePoints.length > 0 && (
              <div
                role="img"
                aria-label={buildSparklineAriaLabel(sparklinePoints)}
                className="w-full h-8 mt-1 flex items-end justify-center gap-1 opacity-85"
              >
                {sparklinePoints.map((rVal, i) => (
                  <div
                    key={i}
                    aria-hidden="true"
                    className="w-1.5 rounded-t transition-all"
                    style={{
                      height: `${Math.max(15, Math.min(100, (rVal / (numVal || 1)) * 100))}%`,
                      backgroundColor: valueColor,
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        );
      }}
    </PanelWrapper>
  );
}
