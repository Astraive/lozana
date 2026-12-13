export const RELATIVE_TIME_PRESETS = [
  { label: "Last 5m", value: "5m", durationMs: 5 * 60 * 1000, bin: "15s" },
  { label: "Last 15m", value: "15m", durationMs: 15 * 60 * 1000, bin: "1m" },
  { label: "Last 1h", value: "1h", durationMs: 60 * 60 * 1000, bin: "5m" },
  { label: "Last 6h", value: "6h", durationMs: 6 * 60 * 60 * 1000, bin: "15m" },
  { label: "Last 24h", value: "24h", durationMs: 24 * 60 * 60 * 1000, bin: "1h" },
  { label: "Last 7d", value: "7d", durationMs: 7 * 24 * 60 * 60 * 1000, bin: "6h" },
  { label: "Last 30d", value: "30d", durationMs: 30 * 24 * 60 * 60 * 1000, bin: "1d" },
] as const;

export type TimeRangePreset = (typeof RELATIVE_TIME_PRESETS)[number];
export const TIME_RANGE_PRESETS = RELATIVE_TIME_PRESETS;

export type RelativeTimePreset = (typeof RELATIVE_TIME_PRESETS)[number]["value"];

export interface RelativeTimeRange {
  type: "relative";
  preset: RelativeTimePreset;
}

export interface AbsoluteTimeRange {
  type: "absolute";
  from: string; // ISO-8601 UTC timestamp
  to: string; // ISO-8601 UTC timestamp
}

export type TimeRange = RelativeTimeRange | AbsoluteTimeRange;

export const DEFAULT_TIME_RANGE: RelativeTimeRange = {
  type: "relative",
  preset: "1h",
};

export interface AutoRefreshOption {
  readonly value: number;
  readonly label: string;
}

export const AUTO_REFRESH_OPTIONS = [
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

export function isAnalyticalRoute(pathname: string): boolean {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");
  return ANALYTICAL_ROUTES.has(normalized);
}

const PRESET_MAP = new Map<string, (typeof RELATIVE_TIME_PRESETS)[number]>(
  RELATIVE_TIME_PRESETS.map((preset) => [preset.value, preset]),
);

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function isRelativeTimePreset(value: unknown): value is RelativeTimePreset {
  return typeof value === "string" && PRESET_MAP.has(value);
}

export function isTimeRangePreset(value: string): boolean {
  return PRESET_MAP.has(value);
}

/**
 * Parse a UTC date-time string entered by the user or passed via URL/store.
 * Accepts:
 * - "YYYY-MM-DD HH:mm:ss UTC" / "YYYY-MM-DD HH:mm:ss" / "YYYY-MM-DD HH:mm"
 * - Standard ISO-8601 timestamps (with Z or explicit offset)
 * Returns canonical ISO-8601 UTC string, or null if invalid.
 */
export function parseUtcInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match "YYYY-MM-DD HH:mm[:ss[.sss]] [UTC|Z]" or "YYYY-MM-DDTHH:mm[:ss[.sss]]" without offset
  const localStyle = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:\s*UTC|Z)?$/i,
  );
  if (localStyle) {
    const year = Number(localStyle[1]);
    const month = Number(localStyle[2]);
    const day = Number(localStyle[3]);
    const hour = Number(localStyle[4]);
    const minute = Number(localStyle[5]);
    const second = localStyle[6] ? Number(localStyle[6]) : 0;
    const ms = localStyle[7] ? Number(localStyle[7].padEnd(3, "0")) : 0;

    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return null;
    }

    const timestamp = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    const date = new Date(timestamp);
    // Guard against rollover dates like 2026-02-31
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date.toISOString();
  }

  // Fallback to strict ISO-8601 parsing with timezone offset or Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }

  return null;
}

export function isValidAbsoluteRange(from: string, to: string): boolean {
  const fromIso = parseUtcInput(from);
  const toIso = parseUtcInput(to);
  if (!fromIso || !toIso) return false;
  return Date.parse(fromIso) < Date.parse(toIso);
}

/**
 * Normalize a persisted, URL-supplied, or caller-provided time range into a
 * valid discriminated-union TimeRange. Migrates legacy string presets cleanly.
 */
export function normalizeTimeRange(
  candidate: unknown,
  fallback: TimeRange = DEFAULT_TIME_RANGE,
): TimeRange {
  if (isRelativeTimePreset(candidate)) {
    return { type: "relative", preset: candidate };
  }

  if (candidate && typeof candidate === "object") {
    const record = candidate as Record<string, unknown>;
    if (record.type === "relative" && isRelativeTimePreset(record.preset)) {
      return { type: "relative", preset: record.preset };
    }
    if (
      record.type === "absolute" &&
      typeof record.from === "string" &&
      typeof record.to === "string"
    ) {
      const fromIso = parseUtcInput(record.from);
      const toIso = parseUtcInput(record.to);
      if (fromIso && toIso && Date.parse(fromIso) < Date.parse(toIso)) {
        return { type: "absolute", from: fromIso, to: toIso };
      }
    }
  }

  return fallback;
}

export function timeRangeEquals(a: TimeRange, b: TimeRange): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "relative" && b.type === "relative") {
    return a.preset === b.preset;
  }
  if (a.type === "absolute" && b.type === "absolute") {
    return a.from === b.from && a.to === b.to;
  }
  return false;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Format a Date or ISO string as "YYYY-MM-DD HH:mm:ss UTC" for editable inputs. */
export function formatUtcInput(dateOrIso: Date | string): string {
  const date = typeof dateOrIso === "string" ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())} UTC`;
}

/** Resolve concrete UTC bounds for prefilling the absolute range inputs. */
export function resolveRangeBounds(
  range: TimeRange,
  nowMs: number = Date.now(),
): { from: string; to: string } {
  if (range.type === "absolute") {
    return {
      from: formatUtcInput(range.from),
      to: formatUtcInput(range.to),
    };
  }
  const durationMs = PRESET_MAP.get(range.preset)?.durationMs ?? 60 * 60 * 1000;
  return {
    from: formatUtcInput(new Date(nowMs - durationMs)),
    to: formatUtcInput(new Date(nowMs)),
  };
}

/** Format the compact display label shown on the TimeRangePicker trigger button. */
export function formatTimeRangeLabel(range: TimeRange): string {
  if (range.type === "relative") {
    return PRESET_MAP.get(range.preset)?.label ?? `Last ${range.preset}`;
  }

  const from = new Date(range.from);
  const to = new Date(range.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return "Custom range";
  }

  const sameYear = from.getUTCFullYear() === to.getUTCFullYear();
  const sameDay =
    sameYear &&
    from.getUTCMonth() === to.getUTCMonth() &&
    from.getUTCDate() === to.getUTCDate();

  const fromDate = `${SHORT_MONTHS[from.getUTCMonth()]} ${pad2(from.getUTCDate())}`;
  const toDate = `${SHORT_MONTHS[to.getUTCMonth()]} ${pad2(to.getUTCDate())}`;
  const fromTime = `${pad2(from.getUTCHours())}:${pad2(from.getUTCMinutes())}`;
  const toTime = `${pad2(to.getUTCHours())}:${pad2(to.getUTCMinutes())}`;

  if (sameDay) {
    return `${fromDate}, ${fromTime} – ${toTime} UTC`;
  }
  return `${fromDate} ${fromTime} – ${toDate} ${toTime} UTC`;
}

export function formatTimeRangeTitle(range: TimeRange): string {
  if (range.type === "relative") {
    return formatTimeRangeLabel(range);
  }
  return `${formatUtcInput(range.from)} – ${formatUtcInput(range.to)}`;
}

/** Parse time range from URLSearchParams (`range=...` or `from=...&to=...`). */
export function parseTimeRangeFromSearchParams(params: URLSearchParams): TimeRange | null {
  const from = params.get("from");
  const to = params.get("to");
  if (from && to) {
    const fromIso = parseUtcInput(from);
    const toIso = parseUtcInput(to);
    if (fromIso && toIso && Date.parse(fromIso) < Date.parse(toIso)) {
      return { type: "absolute", from: fromIso, to: toIso };
    }
  }

  const preset = params.get("range");
  if (isRelativeTimePreset(preset)) {
    return { type: "relative", preset };
  }

  return null;
}

/** Write time range into URLSearchParams while preserving unrelated params (e.g. `q`). */
export function writeTimeRangeToSearchParams(
  params: URLSearchParams,
  range: TimeRange,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (range.type === "relative") {
    next.set("range", range.preset);
    next.delete("from");
    next.delete("to");
  } else {
    next.delete("range");
    next.set("from", range.from);
    next.set("to", range.to);
  }
  return next;
}

/**
 * Resolve effective TanStack Query `refetchInterval` (ms or false).
 * - Explicit `false` override always disables polling (e.g. paused LogStreamPanel).
 * - Absolute time ranges automatically pause live polling.
 * - Explicit numeric override is honored on relative ranges.
 * - Otherwise uses global `autoRefreshSeconds` from app store (0 = Off).
 */
export function resolveAutoRefreshInterval(
  autoRefreshSeconds: number,
  timeRange: TimeRange,
  override?: number | false,
): number | false {
  if (override === false) return false;
  if (timeRange.type === "absolute") return false;
  if (override !== undefined) return override;
  return Number.isFinite(autoRefreshSeconds) && autoRefreshSeconds > 0
    ? autoRefreshSeconds * 1000
    : false;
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

export function getTimeRangeLabel(range: TimeRange | string): string {
  if (typeof range !== "string") {
    return formatTimeRangeLabel(range);
  }
  const preset = PRESET_MAP.get(range);
  return preset ? preset.label : `Last ${range}`;
}

function binForMinutes(minutes: number): string {
  if (minutes <= 5) return "15s";
  if (minutes <= 30) return "1m";
  if (minutes <= 120) return "5m";
  if (minutes <= 360) return "15m";
  if (minutes <= 1_440) return "1h";
  if (minutes <= 10_080) return "6h";
  return "1d";
}

export function getTimeRangeBin(range: TimeRange | string): string {
  if (typeof range !== "string") {
    if (range.type === "relative") {
      return PRESET_MAP.get(range.preset)?.bin ?? getTimeRangeBin(range.preset);
    }
    const fromMs = Date.parse(range.from);
    const toMs = Date.parse(range.to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
      return "5m";
    }
    return binForMinutes((toMs - fromMs) / 60_000);
  }

  const preset = PRESET_MAP.get(range);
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

  return binForMinutes(minutes);
}

export function formatAutoRefreshLabel(seconds: number): string {
  const match = AUTO_REFRESH_OPTIONS.find((opt) => opt.value === seconds);
  if (match) return match.label;
  if (seconds <= 0) return "Off";
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}
