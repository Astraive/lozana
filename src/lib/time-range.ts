import { isLqlDuration } from "@/lib/lql/query-contract";

export interface TimeRangePreset {
  readonly label: string;
  readonly value: string;
  readonly bin: string;
}

export const TIME_RANGE_PRESETS: readonly TimeRangePreset[] = [
  { label: "Last 5m", value: "5m", bin: "15s" },
  { label: "Last 15m", value: "15m", bin: "1m" },
  { label: "Last 1h", value: "1h", bin: "5m" },
  { label: "Last 6h", value: "6h", bin: "15m" },
  { label: "Last 24h", value: "24h", bin: "1h" },
  { label: "Last 7d", value: "7d", bin: "6h" },
  { label: "Last 30d", value: "30d", bin: "1d" },
] as const;

export interface AutoRefreshOption {
  readonly value: number;
  readonly label: string;
}

export const AUTO_REFRESH_OPTIONS: readonly AutoRefreshOption[] = [
  { value: 0, label: "Off" },
  { value: 5, label: "5s" },
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
] as const;

export const ANALYTICAL_ROUTES = new Set([
  "/",
  "/errors",
  "/explore",
  "/traces",
  "/dashboards",
]);

export const DEFAULT_TIME_RANGE = "1h";

export function isAnalyticalRoute(pathname: string): boolean {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");
  return ANALYTICAL_ROUTES.has(normalized);
}

export function isTimeRangePreset(value: string): boolean {
  return TIME_RANGE_PRESETS.some((preset) => preset.value === value);
}

export function normalizeTimeRange(
  value: unknown,
  fallback = DEFAULT_TIME_RANGE,
): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (isLqlDuration(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
}

export function getTimeRangeLabel(range: string): string {
  const preset = TIME_RANGE_PRESETS.find((item) => item.value === range);
  return preset ? preset.label : `Last ${range}`;
}

export function getTimeRangeBin(range: string): string {
  const preset = TIME_RANGE_PRESETS.find((item) => item.value === range);
  if (preset) return preset.bin;

  const match = range.trim().match(/^(\d+)(ms|s|m|h|d|w)$/);
  if (!match) return "5m";

  const amount = Number(match[1]);
  const unit = match[2];
  const minutes =
    unit === "ms"
      ? amount / 60_000
      : unit === "s"
      ? amount / 60
      : unit === "m"
      ? amount
      : unit === "h"
      ? amount * 60
      : unit === "d"
      ? amount * 1_440
      : amount * 10_080;

  if (minutes <= 5) return "15s";
  if (minutes <= 30) return "1m";
  if (minutes <= 120) return "5m";
  if (minutes <= 360) return "15m";
  if (minutes <= 1_440) return "1h";
  if (minutes <= 10_080) return "6h";
  return "1d";
}

export function toRefetchInterval(
  autoRefreshSeconds: number,
  override?: number | false,
): number | false {
  if (override !== undefined) return override;
  return Number.isFinite(autoRefreshSeconds) && autoRefreshSeconds > 0
    ? autoRefreshSeconds * 1000
    : false;
}
