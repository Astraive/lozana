import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

interface VirtualizedJsonViewProps {
  rows: Record<string, unknown>[];
}

const ITEM_HEIGHT = 40;
const EXPANDED_LINE_HEIGHT = 20;
const EXPANDED_CHROME_HEIGHT = ITEM_HEIGHT + 16;
const OVERSCAN = 8;
const FALLBACK_VIEWPORT_HEIGHT = 560;

function formatCompactPreview(row: Record<string, unknown>): string {
  const keys = Object.keys(row);
  if (keys.length === 0) return "{}";
  const parts: string[] = [];
  const limit = Math.min(keys.length, 4);
  for (let i = 0; i < limit; i++) {
    const k = keys[i];
    const v = row[k];
    const rendered =
      v === null || v === undefined
        ? String(v)
        : typeof v === "object"
        ? Array.isArray(v)
          ? `[${v.length}]`
          : "{...}"
        : JSON.stringify(v);
    parts.push(`"${k}": ${rendered}`);
  }
  const suffix = keys.length > limit ? `, … (+${keys.length - limit} keys)` : "";
  return `{ ${parts.join(", ")}${suffix} }`;
}

function formatExpandedJson(row: Record<string, unknown>): string {
  try {
    return JSON.stringify(row, null, 2);
  } catch {
    return "{}";
  }
}

function estimateExpandedRowHeight(formattedJson: string): number {
  let lineCount = 1;
  for (let i = 0; i < formattedJson.length; i++) {
    if (formattedJson.charCodeAt(i) === 10) {
      lineCount++;
    }
  }
  return Math.max(ITEM_HEIGHT, EXPANDED_CHROME_HEIGHT + lineCount * EXPANDED_LINE_HEIGHT);
}

interface VirtualizedJsonRowProps {
  idx: number;
  row: Record<string, unknown>;
  isExpanded: boolean;
  formattedJson: string | undefined;
  onToggle: (idx: number) => void;
  onMeasureHeight: (idx: number, height: number) => void;
}

const VirtualizedJsonRow = memo(function VirtualizedJsonRow({
  idx,
  row,
  isExpanded,
  formattedJson,
  onToggle,
  onMeasureHeight,
}: VirtualizedJsonRowProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!isExpanded) return;
    const el = rowRef.current;
    if (!el) return;

    const measure = () => {
      const rectHeight = el.getBoundingClientRect().height;
      const height = Math.ceil(rectHeight > 0 ? rectHeight : el.offsetHeight);
      if (height > 0) {
        onMeasureHeight(idx, height);
      }
    };

    measure();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [idx, isExpanded, formattedJson, onMeasureHeight]);

  return (
    <div
      ref={rowRef}
      data-row-index={idx}
      className="border-b border-border/40 py-1.5"
      style={isExpanded ? undefined : { minHeight: ITEM_HEIGHT }}
    >
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => onToggle(idx)}
        className="w-full flex items-center gap-1.5 text-left hover:bg-accent/40 rounded px-1 py-0.5 transition-colors"
      >
        {isExpanded ? (
          <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        )}
        <span className="text-muted-foreground flex-shrink-0">[{idx}]</span>
        {!isExpanded && (
          <span className="truncate text-foreground/90">{formatCompactPreview(row)}</span>
        )}
      </button>
      {isExpanded && formattedJson !== undefined && (
        <pre className="mt-1 pl-6 pr-2 py-1.5 rounded bg-background/60 overflow-x-auto leading-relaxed">
          {formattedJson}
        </pre>
      )}
    </div>
  );
});

export const VirtualizedJsonView = memo(function VirtualizedJsonView({
  rows,
}: VirtualizedJsonViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);
  const [expandedIndices, setExpandedIndices] = useState<Set<number>>(() => new Set());
  const [measuredHeights, setMeasuredHeights] = useState<Map<number, number>>(() => new Map());
  const [copied, setCopied] = useState(false);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateHeight = () => {
      const next = el.clientHeight > 0 ? el.clientHeight : FALLBACK_VIEWPORT_HEIGHT;
      setViewportHeight((prev) => (prev === next ? prev : next));
    };

    updateHeight();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = 0;
    }
    setScrollTop(0);
    setExpandedIndices(new Set());
    setMeasuredHeights(new Map());
  }, [rows]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    setScrollTop((prev) => (prev === nextTop ? prev : nextTop));
  }, []);

  const toggleIndex = useCallback((idx: number) => {
    setExpandedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
    setMeasuredHeights((prev) => {
      if (!prev.has(idx)) return prev;
      const next = new Map(prev);
      next.delete(idx);
      return next;
    });
  }, []);

  const handleMeasureHeight = useCallback((idx: number, height: number) => {
    if (height <= 0) return;
    setMeasuredHeights((prev) => {
      if (prev.get(idx) === height) return prev;
      const next = new Map(prev);
      next.set(idx, height);
      return next;
    });
  }, []);

  const handleCopyAll = useCallback(async () => {
    let payload: string;
    try {
      payload = JSON.stringify(rows, null, 2);
    } catch {
      payload = "[]";
    }
    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = payload;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
    }
    setCopied(true);
    copyResetTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyResetTimerRef.current = null;
    }, 2000);
  }, [rows]);

  const totalRows = rows.length;

  const expandedDataByIndex = useMemo(() => {
    const map = new Map<number, { formatted: string; estimatedHeight: number }>();
    for (const idx of expandedIndices) {
      if (idx >= 0 && idx < totalRows) {
        const formatted = formatExpandedJson(rows[idx]);
        map.set(idx, {
          formatted,
          estimatedHeight: estimateExpandedRowHeight(formatted),
        });
      }
    }
    return map;
  }, [rows, totalRows, expandedIndices]);

  const layout = useMemo(() => {
    const sortedIndices: number[] = [];
    for (const idx of expandedDataByIndex.keys()) {
      sortedIndices.push(idx);
    }
    sortedIndices.sort((a, b) => a - b);

    const prefixExtras: number[] = [0];
    const heightByIndex = new Map<number, number>();
    let cumulativeExtra = 0;

    for (const idx of sortedIndices) {
      const estimated = expandedDataByIndex.get(idx)?.estimatedHeight ?? ITEM_HEIGHT;
      const measured = measuredHeights.get(idx);
      const height = Math.max(ITEM_HEIGHT, measured ?? estimated);
      heightByIndex.set(idx, height);
      cumulativeExtra += height - ITEM_HEIGHT;
      prefixExtras.push(cumulativeExtra);
    }

    const totalHeight = totalRows * ITEM_HEIGHT + cumulativeExtra;

    const getRowTop = (rowIndex: number): number => {
      if (sortedIndices.length === 0) {
        return rowIndex * ITEM_HEIGHT;
      }
      let lo = 0;
      let hi = sortedIndices.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sortedIndices[mid] < rowIndex) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      return rowIndex * ITEM_HEIGHT + prefixExtras[lo];
    };

    const getRowHeight = (rowIndex: number): number => {
      return heightByIndex.get(rowIndex) ?? ITEM_HEIGHT;
    };

    const findFirstVisibleIndex = (offsetTop: number): number => {
      if (totalRows === 0 || offsetTop <= 0) return 0;
      if (sortedIndices.length === 0) {
        return Math.min(totalRows, Math.floor(offsetTop / ITEM_HEIGHT));
      }
      let lo = 0;
      let hi = totalRows;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (getRowTop(mid) + getRowHeight(mid) > offsetTop) {
          hi = mid;
        } else {
          lo = mid + 1;
        }
      }
      return lo;
    };

    const findLastVisibleIndex = (offsetBottom: number): number => {
      if (totalRows === 0) return -1;
      if (sortedIndices.length === 0) {
        return Math.min(totalRows - 1, Math.max(0, Math.ceil(offsetBottom / ITEM_HEIGHT) - 1));
      }
      let lo = 0;
      let hi = totalRows;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (getRowTop(mid) >= offsetBottom) {
          hi = mid;
        } else {
          lo = mid + 1;
        }
      }
      return Math.max(0, lo - 1);
    };

    return {
      totalHeight,
      getRowTop,
      findFirstVisibleIndex,
      findLastVisibleIndex,
    };
  }, [expandedDataByIndex, measuredHeights, totalRows]);

  const effectiveHeight = viewportHeight > 0 ? viewportHeight : FALLBACK_VIEWPORT_HEIGHT;
  const firstVisible = layout.findFirstVisibleIndex(scrollTop);
  const lastVisible = layout.findLastVisibleIndex(scrollTop + effectiveHeight);
  const startIndex = Math.max(0, Math.min(totalRows, firstVisible - OVERSCAN));
  const endIndex =
    totalRows === 0 ? 0 : Math.min(totalRows, Math.max(startIndex, lastVisible + 1 + OVERSCAN));
  const visibleRows = rows.slice(startIndex, endIndex);
  const topPadding = layout.getRowTop(startIndex);
  const bottomPadding = Math.max(0, layout.totalHeight - layout.getRowTop(endIndex));

  return (
    <div className="flex flex-col h-full rounded-lg bg-muted/40 border border-border overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-card/70 text-xs text-muted-foreground">
        <span className="font-mono">
          {totalRows === 0
            ? "0 events"
            : `Showing ${startIndex + 1}–${endIndex} of ${totalRows} events`}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          onClick={handleCopyAll}
          title="Copy to clipboard"
          aria-label="Copy to clipboard"
        >
          {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="virtualized-json-scroll"
        className="flex-1 overflow-auto p-3 font-mono text-xs text-foreground"
      >
        {totalRows === 0 ? (
          <div className="text-center py-8 text-muted-foreground">[]</div>
        ) : (
          <div>
            {topPadding > 0 && (
              <div
                aria-hidden="true"
                data-testid="virtualized-json-top-spacer"
                style={{ height: topPadding }}
              />
            )}
            {visibleRows.map((row, offset) => {
              const idx = startIndex + offset;
              const isExpanded = expandedIndices.has(idx);
              return (
                <VirtualizedJsonRow
                  key={idx}
                  idx={idx}
                  row={row}
                  isExpanded={isExpanded}
                  formattedJson={expandedDataByIndex.get(idx)?.formatted}
                  onToggle={toggleIndex}
                  onMeasureHeight={handleMeasureHeight}
                />
              );
            })}
            {bottomPadding > 0 && (
              <div
                aria-hidden="true"
                data-testid="virtualized-json-bottom-spacer"
                style={{ height: bottomPadding }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
});
