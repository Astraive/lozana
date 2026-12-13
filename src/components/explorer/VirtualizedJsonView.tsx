import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

interface VirtualizedJsonViewProps {
  rows: Record<string, unknown>[];
}

const ITEM_HEIGHT = 40;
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

export const VirtualizedJsonView = memo(function VirtualizedJsonView({
  rows,
}: VirtualizedJsonViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);
  const [expandedIndices, setExpandedIndices] = useState<Set<number>>(() => new Set());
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
  }, [rows]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    setScrollTop((prev) => {
      const prevRow = Math.floor(prev / ITEM_HEIGHT);
      const nextRow = Math.floor(nextTop / ITEM_HEIGHT);
      return prevRow === nextRow ? prev : nextTop;
    });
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
  const effectiveHeight = viewportHeight > 0 ? viewportHeight : FALLBACK_VIEWPORT_HEIGHT;
  const startIndex = Math.max(0, Math.min(totalRows, Math.floor(scrollTop / ITEM_HEIGHT) - OVERSCAN));
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + effectiveHeight) / ITEM_HEIGHT) + OVERSCAN,
  );
  const visibleRows = rows.slice(startIndex, endIndex);
  const topPadding = startIndex * ITEM_HEIGHT;
  const bottomPadding = Math.max(0, (totalRows - endIndex) * ITEM_HEIGHT);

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
            {topPadding > 0 && <div aria-hidden="true" style={{ height: topPadding }} />}
            {visibleRows.map((row, offset) => {
              const idx = startIndex + offset;
              const isExpanded = expandedIndices.has(idx);
              return (
                <div
                  key={idx}
                  className="border-b border-border/40 py-1.5"
                  style={isExpanded ? undefined : { minHeight: ITEM_HEIGHT }}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleIndex(idx)}
                    className="w-full flex items-center gap-1.5 text-left hover:bg-accent/40 rounded px-1 py-0.5 transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                    )}
                    <span className="text-muted-foreground flex-shrink-0">[{idx}]</span>
                    {!isExpanded && (
                      <span className="truncate text-foreground/90">
                        {formatCompactPreview(row)}
                      </span>
                    )}
                  </button>
                  {isExpanded && (
                    <pre className="mt-1 pl-6 pr-2 py-1.5 rounded bg-background/60 overflow-x-auto leading-relaxed">
                      {JSON.stringify(row, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
            {bottomPadding > 0 && <div aria-hidden="true" style={{ height: bottomPadding }} />}
          </div>
        )}
      </div>
    </div>
  );
});
