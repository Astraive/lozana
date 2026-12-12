import { CheckCircle2, AlertTriangle, AlertOctagon } from "lucide-react";
import { PanelWrapper } from "./PanelWrapper";
import { computeGaugeAngle, computeGaugePercentage } from "@/lib/gauge";
import { finiteOr } from "@/lib/panel-math";
import { resolveThresholdStatus, type ThresholdSeverity } from "@/lib/threshold-status";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";

interface GaugePanelProps {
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

function extractGaugeValue(data: QueryResult | undefined): number {
  const rows = data?.rows ?? [];
  if (rows.length === 0) return 0;
  const first = rows[0];
  const k = Object.keys(first)[0];
  return finiteOr(k === undefined ? undefined : first[k], 0);
}

export function GaugePanel({ panel, onEdit, onDelete, onDuplicate }: GaugePanelProps) {
  const min = panel.visualization?.gaugeMin ?? 0;
  const max = panel.visualization?.gaugeMax ?? 100;
  const rawUnit = panel.visualization?.unit;
  const unitLabel =
    rawUnit === "percent" ? "%" : rawUnit && rawUnit !== "none" ? rawUnit : "";
  const formattedUnitSuffix = unitLabel ? (unitLabel === "%" ? "%" : ` ${unitLabel}`) : "";
  const defaultColor = panel.visualization?.color || "#3b82f6";

  const buildSummary = (data: QueryResult | undefined): string => {
    const val = extractGaugeValue(data);
    const formatted = val.toFixed(val % 1 === 0 ? 0 : 1);
    const status = resolveThresholdStatus(val, panel.visualization?.thresholds, defaultColor);
    const statusPart = status ? ` • ${status.label}` : "";
    return `${formatted}${formattedUnitSuffix} (range ${min}–${max})${statusPart}`;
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

        const val = extractGaugeValue(data);
        const percentage = computeGaugePercentage(val, min, max);
        // Angle from -90 to +90 degrees for half circle
        const angle = computeGaugeAngle(percentage);
        const formatted = val.toFixed(val % 1 === 0 ? 0 : 1);

        const thresholdStatus = resolveThresholdStatus(
          val,
          panel.visualization?.thresholds,
          defaultColor,
        );
        const arcColor = thresholdStatus?.color ?? defaultColor;
        const valueText = thresholdStatus
          ? `${formatted}${formattedUnitSuffix} (${thresholdStatus.label})`
          : `${formatted}${formattedUnitSuffix}`;

        return (
          <div className="flex-1 flex flex-col items-center justify-center relative py-2">
            <div
              role="meter"
              aria-label={panel.title}
              aria-valuenow={val}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuetext={valueText}
              className="flex flex-col items-center"
            >
              <div className="relative w-36 h-20 flex items-end justify-center overflow-hidden">
                {/* Background Arc with >= 3:1 contrast track token */}
                <div
                  className="absolute top-0 w-36 h-36 rounded-full border-[12px]"
                  style={{ borderColor: "var(--chart-track)" }}
                  aria-hidden="true"
                />

                {/* Colored Indicator Arc */}
                <div
                  className="absolute top-0 w-36 h-36 rounded-full border-[12px] transition-all duration-500"
                  style={{
                    borderColor: arcColor,
                    clipPath: `polygon(50% 50%, 0 0, 100% 0, 100% 100%)`,
                    transform: `rotate(${angle}deg)`,
                  }}
                  aria-hidden="true"
                />

                <div className="z-10 text-center -mb-1">
                  <span className="text-2xl font-bold font-mono" style={{ color: arcColor }}>
                    {formatted}
                  </span>
                  {unitLabel && (
                    <span className="text-xs text-muted-foreground ml-1">
                      {unitLabel}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between w-36 text-[10px] text-muted-foreground font-mono mt-1 px-1">
                <span>{min}</span>
                <span>{max}</span>
              </div>

              {thresholdStatus && (
                <div
                  className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-mono font-medium"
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
          </div>
        );
      }}
    </PanelWrapper>
  );
}
