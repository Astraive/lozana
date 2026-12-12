import type { Threshold } from "@/types/dashboard";

export type ThresholdSeverity = "normal" | "warning" | "critical";

export interface ThresholdStatus {
  color: string;
  label: string;
  severity: ThresholdSeverity;
  matchedThreshold?: Threshold;
}

function inferSeverity(threshold: Threshold, sortedDesc: Threshold[], matchedIndex: number): ThresholdSeverity {
  const hint = `${threshold.label ?? ""} ${threshold.color}`.toLowerCase();
  if (
    hint.includes("crit") ||
    hint.includes("error") ||
    hint.includes("fail") ||
    hint.includes("danger") ||
    hint.includes("red") ||
    hint.includes("#ef4444") ||
    hint.includes("#e53e3e") ||
    hint.includes("#dc2626") ||
    hint.includes("#ff5c7a")
  ) {
    return "critical";
  }
  if (
    hint.includes("warn") ||
    hint.includes("degrad") ||
    hint.includes("amber") ||
    hint.includes("yellow") ||
    hint.includes("orange") ||
    hint.includes("#f59e0b") ||
    hint.includes("#eab308") ||
    hint.includes("#f97316") ||
    hint.includes("#ffb95f")
  ) {
    return "warning";
  }
  if (
    hint.includes("ok") ||
    hint.includes("norm") ||
    hint.includes("good") ||
    hint.includes("health") ||
    hint.includes("green") ||
    hint.includes("#10b981") ||
    hint.includes("#22c55e")
  ) {
    return "normal";
  }

  // Fallback by position when multiple thresholds exist without semantic color/label hints
  if (sortedDesc.length >= 2 && matchedIndex === 0) return "critical";
  if (sortedDesc.length >= 2 && matchedIndex === 1) return "warning";
  return "warning";
}

function defaultLabelForSeverity(severity: ThresholdSeverity): string {
  switch (severity) {
    case "critical":
      return "Critical";
    case "warning":
      return "Warning";
    default:
      return "Normal";
  }
}

/**
 * Resolves the active threshold status (color, text label, and semantic severity)
 * for a numeric metric value. Returns `null` when no thresholds are configured.
 */
export function resolveThresholdStatus(
  value: number,
  thresholds: Threshold[] | undefined,
  defaultColor: string,
): ThresholdStatus | null {
  if (!thresholds || thresholds.length === 0 || !Number.isFinite(value)) {
    return null;
  }

  const sortedDesc = [...thresholds].sort((a, b) => b.value - a.value);
  for (let i = 0; i < sortedDesc.length; i++) {
    const th = sortedDesc[i];
    if (value >= th.value) {
      const severity = inferSeverity(th, sortedDesc, i);
      return {
        color: th.color,
        label: th.label?.trim() || defaultLabelForSeverity(severity),
        severity,
        matchedThreshold: th,
      };
    }
  }

  return {
    color: defaultColor,
    label: "Normal",
    severity: "normal",
  };
}
