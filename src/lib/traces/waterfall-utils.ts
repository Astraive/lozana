import type { TraceSpan } from "@/lib/traces/trace-builder";

export interface WaterfallFilters {
  searchQuery: string;
  errorOnly: boolean;
  selectedServices: ReadonlySet<string>;
}

export interface FilteredTreeResult {
  visibleIds: Set<string>;
  matchedIds: Set<string>;
  ancestorsById: Map<string, string[]>;
  parentById: Map<string, string>;
  hasActiveFilters: boolean;
}

export interface ZoomWindow {
  startMs: number;
  endMs: number;
}

export type DurationLabelPlacement = "inside" | "outside-right" | "outside-left";

export function isErrorSpan(span: TraceSpan): boolean {
  const level = span.level?.toLowerCase();
  return (
    level === "error" ||
    level === "fatal" ||
    Boolean(
      span.error?.type ||
        span.error?.code ||
        span.error?.message ||
        span.error?.stack ||
        span.error_type ||
        span.error_message ||
        span.error_stack
    )
  );
}

export function spanMatchesSearch(span: TraceSpan, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const fields = [
    span.name,
    span.service,
    span.span_id,
    span.route,
    span.method,
    span.error?.type,
    span.error?.code,
    span.error?.message,
    span.error_type,
    span.error_message,
  ];
  if (
    fields.some(
      (field) => typeof field === "string" && field.toLowerCase().includes(normalizedQuery)
    )
  ) {
    return true;
  }

  if (span.attrs) {
    for (const [key, value] of Object.entries(span.attrs)) {
      if (key.toLowerCase().includes(normalizedQuery)) return true;
      if (value !== undefined && value !== null) {
        const serialized =
          typeof value === "object" ? JSON.stringify(value) : String(value);
        if (serialized.toLowerCase().includes(normalizedQuery)) return true;
      }
    }
  }

  return false;
}

/**
 * Filters a trace hierarchy by search query, error-only flag, and selected services.
 * Always retains ancestor spans of every matching span so parent-child structure stays intact.
 */
export function filterTraceTree(
  rootSpans: TraceSpan[],
  filters: WaterfallFilters
): FilteredTreeResult {
  const normalizedQuery = filters.searchQuery.trim().toLowerCase();
  const hasServiceFilter = filters.selectedServices.size > 0;
  const hasActiveFilters =
    normalizedQuery.length > 0 || filters.errorOnly || hasServiceFilter;

  const visibleIds = new Set<string>();
  const matchedIds = new Set<string>();
  const ancestorsById = new Map<string, string[]>();
  const parentById = new Map<string, string>();
  const visited = new Set<string>();

  function visit(span: TraceSpan, ancestors: string[]): boolean {
    if (visited.has(span.id)) {
      return visibleIds.has(span.id);
    }
    visited.add(span.id);

    ancestorsById.set(span.id, ancestors);
    if (ancestors.length > 0) {
      parentById.set(span.id, ancestors[ancestors.length - 1]);
    }

    const matchesSearch = spanMatchesSearch(span, normalizedQuery);
    const matchesError = !filters.errorOnly || isErrorSpan(span);
    const matchesService =
      !hasServiceFilter || filters.selectedServices.has(span.service);
    const selfMatches = matchesSearch && matchesError && matchesService;

    const nextAncestors = [...ancestors, span.id];
    let anyChildVisible = false;
    for (const child of span.children) {
      if (visit(child, nextAncestors)) {
        anyChildVisible = true;
      }
    }

    if (!hasActiveFilters) {
      visibleIds.add(span.id);
      matchedIds.add(span.id);
      return true;
    }

    if (selfMatches) {
      matchedIds.add(span.id);
      visibleIds.add(span.id);
      return true;
    }

    if (anyChildVisible) {
      visibleIds.add(span.id);
      return true;
    }

    return false;
  }

  for (const root of rootSpans) {
    visit(root, []);
  }

  return {
    visibleIds,
    matchedIds,
    ancestorsById,
    parentById,
    hasActiveFilters,
  };
}

/**
 * Produces the ordered flat list of currently visible spans (respecting active filters
 * and collapsed subtrees) using iterative pre-order DFS with cycle protection.
 */
export function flattenVisibleSpans(
  rootSpans: TraceSpan[],
  collapsedSpans: Record<string, boolean>,
  visibleIds: ReadonlySet<string>
): TraceSpan[] {
  const result: TraceSpan[] = [];
  const visited = new Set<string>();
  const stack: TraceSpan[] = [];

  for (let i = rootSpans.length - 1; i >= 0; i--) {
    stack.push(rootSpans[i]);
  }

  while (stack.length > 0) {
    const span = stack.pop()!;
    if (visited.has(span.id) || !visibleIds.has(span.id)) continue;
    visited.add(span.id);
    result.push(span);

    if (!collapsedSpans[span.id] && span.children.length > 0) {
      for (let i = span.children.length - 1; i >= 0; i--) {
        stack.push(span.children[i]);
      }
    }
  }

  return result;
}

/**
 * Returns the next failing span in trace order after `currentSpanId`, wrapping around
 * to the first failing span when at or past the last one.
 */
export function getNextErrorSpan(
  orderedSpans: TraceSpan[],
  currentSpanId?: string | null
): TraceSpan | null {
  const errorSpans = orderedSpans.filter(isErrorSpan);
  if (errorSpans.length === 0) return null;
  if (!currentSpanId) return errorSpans[0];

  const currentIdx = errorSpans.findIndex((s) => s.id === currentSpanId);
  if (currentIdx >= 0) {
    return errorSpans[(currentIdx + 1) % errorSpans.length];
  }

  const orderedIdx = orderedSpans.findIndex((s) => s.id === currentSpanId);
  if (orderedIdx >= 0) {
    for (let i = orderedIdx + 1; i < orderedSpans.length; i++) {
      if (isErrorSpan(orderedSpans[i])) return orderedSpans[i];
    }
  }

  return errorSpans[0];
}

export function clampZoomWindow(
  startMs: number,
  endMs: number,
  totalDurationMs: number
): ZoomWindow {
  const safeTotal = Math.max(1, totalDurationMs);
  const minWindow = Math.min(safeTotal, Math.max(1, safeTotal * 0.005));
  const rawStart = Math.min(startMs, endMs);
  const rawEnd = Math.max(startMs, endMs);

  let clampedStart = Math.max(0, Math.min(safeTotal - minWindow, rawStart));
  const clampedEnd = Math.min(safeTotal, Math.max(clampedStart + minWindow, rawEnd));

  if (clampedEnd - clampedStart < minWindow) {
    clampedStart = Math.max(0, clampedEnd - minWindow);
  }

  return { startMs: clampedStart, endMs: clampedEnd };
}

export function zoomInWindow(
  current: ZoomWindow,
  totalDurationMs: number
): ZoomWindow {
  const span = current.endMs - current.startMs;
  const center = current.startMs + span / 2;
  const nextSpan = span / 2;
  return clampZoomWindow(center - nextSpan / 2, center + nextSpan / 2, totalDurationMs);
}

export function zoomOutWindow(
  current: ZoomWindow,
  totalDurationMs: number
): ZoomWindow | null {
  const safeTotal = Math.max(1, totalDurationMs);
  const span = current.endMs - current.startMs;
  const nextSpan = span * 2;
  if (nextSpan >= safeTotal * 0.99) {
    return null;
  }
  const center = current.startMs + span / 2;
  let nextStart = center - nextSpan / 2;
  let nextEnd = center + nextSpan / 2;
  if (nextStart < 0) {
    nextEnd = Math.min(safeTotal, nextEnd - nextStart);
    nextStart = 0;
  }
  if (nextEnd > safeTotal) {
    nextStart = Math.max(0, nextStart - (nextEnd - safeTotal));
    nextEnd = safeTotal;
  }
  return clampZoomWindow(nextStart, nextEnd, safeTotal);
}

export function formatSpanDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "<1ms";
  if (durationMs < 1) return "<1ms";
  if (durationMs < 10) {
    const rounded = Number(durationMs.toFixed(1));
    return `${rounded}ms`;
  }
  return `${durationMs.toFixed(0)}ms`;
}

export function formatAxisTickMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  if (ms < 10) return `${Number(ms.toFixed(1))}ms`;
  return `${ms.toFixed(0)}ms`;
}

/**
 * Determines whether a duration label fits inside a Gantt bar or should render
 * cleanly outside to the right or left so narrow/sub-10ms spans never clip.
 */
export function getDurationLabelPlacement(
  leftPercent: number,
  widthPercent: number
): DurationLabelPlacement {
  if (widthPercent >= 18) return "inside";
  const rightEdge = leftPercent + widthPercent;
  if (rightEdge > 82) return "outside-left";
  return "outside-right";
}

/**
 * Caps indentation step depth so deeply nested spans (up to depth 8+) keep
 * readable span names without pushing them off the hierarchy column.
 */
export function getIndentedPaddingPx(depth: number): number {
  const safeDepth = Math.max(0, depth);
  const primaryDepth = Math.min(safeDepth, 5);
  const overflowDepth = Math.min(Math.max(0, safeDepth - 5), 4);
  return 8 + primaryDepth * 14 + overflowDepth * 5;
}

/**
 * Returns true when keyboard focus is inside an editable form control so
 * single-key triage shortcuts (j, k, e, /) never hijack typing.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return true;
  }
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}
