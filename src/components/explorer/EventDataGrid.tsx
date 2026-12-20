import { memo, useState, useMemo, useRef, useEffect, useCallback, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  SortableTableHead,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  GitBranch,
  Copy,
  Check,
  Columns,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Split,
  Eye,
  AlertTriangle,
  RefreshCw,
  Plus,
  Minus,
  LayoutGrid,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { writeTextWithFeedback } from "@/lib/clipboard";
import {
  computeColumnSchemaSignature,
  getExploreRowKey,
  isAggregateColumnSchema,
  resolveSortColumn,
} from "@/lib/explore-state";
import { isLqlIdentifier } from "@/lib/lql/query-contract";
import type { LozaEvent } from "@/types/event";

interface EventDataGridProps {
  events: (LozaEvent | Record<string, unknown>)[];
  columns?: string[];
  onSelectEvent: (event: LozaEvent | Record<string, unknown>) => void;
  onViewTrace?: (traceId: string) => void;
  onFilterByValue?: (field: string, operator: "=" | "!=", value: string) => void;
  onGroupBy?: (field: string) => void;
  selectedEventId?: string;
  selectedEventKey?: string;
  selectedForDiff?: (LozaEvent | Record<string, unknown>)[];
  onToggleDiffSelect?: (event: LozaEvent | Record<string, unknown>) => void;
  onClearDiff?: () => void;
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
}

const DEFAULT_VISIBLE_COLUMNS = [
  "timestamp",
  "service",
  "level",
  "event",
  "duration_ms",
  "status_code",
  "route",
  "trace_id",
];

const ROW_HEIGHT = 36;
const OVERSCAN = 10;
const DEFAULT_VIEWPORT_HEIGHT = 600;

const CANONICAL_COLUMN_SET = new Set([
  "event_id",
  "timestamp",
  "received_at",
  "service",
  "version",
  "environment",
  "release",
  "deployment_id",
  "region",
  "host",
  "event",
  "kind",
  "level",
  "outcome",
  "event_state",
  "message",
  "error_code",
  "error_type",
  "error_message",
  "error_stack",
  "duration_ms",
  "started_at",
  "finished_at",
  "request_id",
  "trace_id",
  "span_id",
  "parent_span_id",
  "incident_id",
  "method",
  "path",
  "route",
  "status_code",
  "user_agent",
  "http_status",
  "sdk_name",
  "sdk_version",
  "schema_version",
  "event_version",
  "attrs",
  "process",
  "checkpoints",
  "user",
  "tenant",
  "http",
  "resource",
]);

function serializeStableValue(val: unknown, seen = new WeakSet<object>()): string {
  if (val === null) return "null";
  if (val === undefined) return "undefined";
  if (typeof val !== "object") return JSON.stringify(val);
  if (seen.has(val)) return '"[Circular]"';
  seen.add(val);
  if (Array.isArray(val)) {
    return `[${val.map((item) => serializeStableValue(item, seen)).join(",")}]`;
  }
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${serializeStableValue(v, seen)}`).join(",")}}`;
}

/**
 * Stable identifier for a grid row. Both the row's rendered identity and the
 * copy-success feedback use this so they always agree, including for events
 * that have no `event_id` (where the fallback is the row index).
 */
export function getEventRowId(
  event: LozaEvent | Record<string, unknown>,
  index: number,
): string {
  return String(event.event_id || index);
}

const EMPTY_DIFF_EVENTS: (LozaEvent | Record<string, unknown>)[] = [];

/**
 * Deterministic selection/diff key for any query row. Uses `event_id` when
 * present, or a canonicalized content key when `event_id` is absent so rows
 * without `event_id` (e.g. `summarize` / `project`) do not collide and remain
 * stable across sorting.
 */
export function getStableRowKey(
  event: LozaEvent | Record<string, unknown>,
): string {
  const rawId = event.event_id;
  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== "") {
    return String(rawId);
  }
  return `row:${serializeStableValue(event)}`;
}

function resolveDefaultVisibleColumns(allColumns: string[]): string[] {
  if (allColumns.length === 0) {
    return DEFAULT_VISIBLE_COLUMNS;
  }
  if (allColumns.length <= 8) {
    return allColumns;
  }
  const presentDefaults = DEFAULT_VISIBLE_COLUMNS.filter((col) =>
    allColumns.includes(col),
  );
  if (presentDefaults.length >= 4) {
    const computedExtras = allColumns.filter(
      (col) => !CANONICAL_COLUMN_SET.has(col) && !presentDefaults.includes(col),
    );
    return [...presentDefaults, ...computedExtras.slice(0, 4)];
  }
  return allColumns.slice(0, 8);
}

export const EventDataGrid = memo(function EventDataGrid({
  events,
  columns: providedColumns,
  onSelectEvent,
  onViewTrace,
  onFilterByValue,
  onGroupBy,
  selectedEventId,
  selectedEventKey,
  selectedForDiff = EMPTY_DIFF_EVENTS,
  onToggleDiffSelect,
  onClearDiff,
  isLoading = false,
  isError = false,
  errorMessage,
  onRetry,
}: EventDataGridProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedResetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const copyRequestId = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLTableSectionElement | null>(null);
  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const pendingFocusIndexRef = useRef<number | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [sortColumn, setSortColumn] = useState<string>("timestamp");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [columnOverridesBySchema, setColumnOverridesBySchema] = useState<
    Record<string, string[]>
  >({});

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = 0;
    }
    setScrollTop(0);
  }, [events]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    setScrollTop((prev) => {
      const prevRow = Math.floor(prev / ROW_HEIGHT);
      const nextRow = Math.floor(nextTop / ROW_HEIGHT);
      return prevRow === nextRow ? prev : nextTop;
    });
  }, []);

  useEffect(
    () => () => {
      copyRequestId.current += 1;
      clearTimeout(copiedResetTimer.current);
    },
    [],
  );

  // Determine all available columns: prefer server-returned columns first, then
  // scan every loaded row so sparse attributes appearing after row 100 are never dropped.
  // When server-returned columns are provided, avoid re-introducing canonical columns
  // that were intentionally omitted by a projection.
  const allColumns = useMemo(() => {
    const cols = new Set<string>();
    const hasProvided = Boolean(providedColumns && providedColumns.length > 0);
    if (providedColumns && providedColumns.length > 0) {
      for (const col of providedColumns) {
        cols.add(col);
      }
    }
    for (const evt of events) {
      for (const k of Object.keys(evt)) {
        if (!hasProvided || !CANONICAL_COLUMN_SET.has(k)) {
          cols.add(k);
        }
      }
    }
    return Array.from(cols);
  }, [events, providedColumns]);

  const schemaSignature = useMemo(
    () => computeColumnSchemaSignature(allColumns),
    [allColumns],
  );

  const defaultVisibleColumns = useMemo(
    () => resolveDefaultVisibleColumns(allColumns),
    [allColumns],
  );

  const visibleColumns = useMemo(() => {
    const override = schemaSignature
      ? columnOverridesBySchema[schemaSignature]
      : undefined;
    if (override) {
      const valid = override.filter((col) => allColumns.includes(col));
      return valid.length > 0 ? valid : defaultVisibleColumns;
    }
    return defaultVisibleColumns;
  }, [schemaSignature, columnOverridesBySchema, allColumns, defaultVisibleColumns]);

  const hasCustomColumns = useMemo(() => {
    if (visibleColumns.length !== defaultVisibleColumns.length) return true;
    return visibleColumns.some((col, idx) => col !== defaultVisibleColumns[idx]);
  }, [visibleColumns, defaultVisibleColumns]);

  const toggleColumn = (col: string) => {
    if (!schemaSignature) return;
    setColumnOverridesBySchema((prev) => {
      const current = prev[schemaSignature] ?? defaultVisibleColumns;
      const next = current.includes(col)
        ? current.filter((c) => c !== col)
        : [...current, col];
      return {
        ...prev,
        [schemaSignature]: next,
      };
    });
  };

  const resetColumns = () => {
    if (!schemaSignature) return;
    setColumnOverridesBySchema((prev) => {
      const next = { ...prev };
      delete next[schemaSignature];
      return next;
    });
  };

  const effectiveSortColumn = useMemo(
    () => resolveSortColumn(sortColumn, allColumns),
    [sortColumn, allColumns],
  );

  const isAggregateResult = useMemo(
    () => !isError && isAggregateColumnSchema(allColumns),
    [allColumns, isError],
  );

  // Sort events
  const sortedEvents = useMemo(() => {
    if (!effectiveSortColumn) return events;
    return [...events].sort((a, b) => {
      const aVal = (a as Record<string, unknown>)[effectiveSortColumn];
      const bVal = (b as Record<string, unknown>)[effectiveSortColumn];
      if (aVal === bVal) return 0;
      if (aVal === undefined || aVal === null) return 1;
      if (bVal === undefined || bVal === null) return -1;

      if (typeof aVal === "number" && typeof bVal === "number") {
        return sortDirection === "asc" ? aVal - bVal : bVal - aVal;
      }
      return sortDirection === "asc"
        ? String(aVal).localeCompare(String(bVal))
        : String(bVal).localeCompare(String(aVal));
    });
  }, [events, effectiveSortColumn, sortDirection]);

  // Measure scroll viewport height for row virtualization
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateHeight = () => {
      const next = container.clientHeight > 0 ? container.clientHeight : DEFAULT_VIEWPORT_HEIGHT;
      setViewportHeight((prev) => (prev === next ? prev : next));
    };
    updateHeight();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const measured = entry.contentRect.height || container.clientHeight;
        const next = measured > 0 ? measured : DEFAULT_VIEWPORT_HEIGHT;
        setViewportHeight((prev) => (prev === next ? prev : next));
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Compute virtualized row slice
  const totalRows = sortedEvents.length;
  const effectiveViewportHeight =
    viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT_HEIGHT;
  const maxScrollTop = Math.max(
    0,
    totalRows * ROW_HEIGHT - effectiveViewportHeight,
  );
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(
    0,
    Math.min(totalRows, Math.floor(clampedScrollTop / ROW_HEIGHT) - OVERSCAN),
  );
  const visibleCount = Math.ceil(effectiveViewportHeight / ROW_HEIGHT);
  const endIndex = Math.min(
    totalRows,
    Math.floor(clampedScrollTop / ROW_HEIGHT) + visibleCount + OVERSCAN,
  );
  const visibleRows = sortedEvents.slice(startIndex, endIndex);
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);
  const totalColSpan = visibleColumns.length + (onToggleDiffSelect ? 2 : 1);

  const activeFocusedIndex =
    totalRows === 0 ? -1 : Math.min(Math.max(focusedIndex, 0), totalRows - 1);

  useEffect(() => {
    if (pendingFocusIndexRef.current === null) return;
    const targetIdx = pendingFocusIndexRef.current;
    const rowEl = rowRefs.current.get(targetIdx);
    if (rowEl) {
      pendingFocusIndexRef.current = null;
      rowEl.focus({ preventScroll: true });
    }
  }, [activeFocusedIndex, startIndex, endIndex]);

  const moveFocusToRow = useCallback(
    (nextIndex: number) => {
      if (totalRows === 0) return;
      const clamped = Math.min(Math.max(nextIndex, 0), totalRows - 1);
      setFocusedIndex(clamped);
      pendingFocusIndexRef.current = clamped;

      const container = scrollContainerRef.current;
      if (container) {
        const headerHeight = headerRef.current?.offsetHeight ?? 40;
        const containerHeight =
          container.clientHeight > 0
            ? container.clientHeight
            : DEFAULT_VIEWPORT_HEIGHT;
        const visibleBodyHeight = Math.max(
          ROW_HEIGHT,
          containerHeight - headerHeight,
        );
        const rowTop = clamped * ROW_HEIGHT;
        const rowBottom = rowTop + ROW_HEIGHT;
        if (rowTop < container.scrollTop) {
          container.scrollTop = rowTop;
          setScrollTop(rowTop);
        } else if (rowBottom > container.scrollTop + visibleBodyHeight) {
          const nextScrollTop = rowBottom - visibleBodyHeight;
          container.scrollTop = nextScrollTop;
          setScrollTop(nextScrollTop);
        }
      }
    },
    [totalRows],
  );

  const handleRowKeyDown = (
    e: React.KeyboardEvent<HTMLTableRowElement>,
    evt: LozaEvent | Record<string, unknown>,
    idx: number,
  ) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target !== e.currentTarget) {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "button, input, a, select, textarea, [role='button'], [role='menuitem'], [role='menu']",
        )
      ) {
        return;
      }
    }

    switch (e.key) {
      case "ArrowDown":
      case "j":
        e.preventDefault();
        moveFocusToRow(idx + 1);
        break;
      case "ArrowUp":
      case "k":
        e.preventDefault();
        moveFocusToRow(idx - 1);
        break;
      case "Home":
        e.preventDefault();
        moveFocusToRow(0);
        break;
      case "End":
        e.preventDefault();
        moveFocusToRow(totalRows - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        setFocusedIndex(idx);
        onSelectEvent(evt);
        break;
    }
  };

  const handleSort = (col: string) => {
    if (effectiveSortColumn === col) {
      setSortColumn(col);
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(col);
      setSortDirection("desc");
    }
  };

  const copyEventJson = (
    event: LozaEvent | Record<string, unknown>,
    e: React.MouseEvent,
    index: number,
  ) => {
    e.stopPropagation();
    const key = getEventRowId(event, index);
    const requestId = ++copyRequestId.current;
    void writeTextWithFeedback(
      JSON.stringify(event, null, 2),
      key,
      navigator.clipboard,
      {
        onSuccess: (copiedId) => {
          if (requestId !== copyRequestId.current) return;
          clearTimeout(copiedResetTimer.current);
          setCopiedId(copiedId);
          toast.success("Event JSON copied to clipboard");
          copiedResetTimer.current = setTimeout(() => {
            copiedResetTimer.current = undefined;
            setCopiedId(null);
          }, 1500);
        },
        onError: () => toast.error("Failed to copy event JSON"),
      },
    );
  };

  const getFilterableScalarValue = (col: string, val: unknown): string | null => {
    if (!onFilterByValue || !isLqlIdentifier(col)) return null;
    if (val === undefined || val === null || typeof val === "object") return null;
    if (col === "status_code" || col === "http_status") {
      const code = Number(val);
      if (Number.isNaN(code) || code === 0) return null;
    }
    const str = String(val);
    return str.trim() === "" ? null : str;
  };

  const copyCellValue = (value: string) => {
    void writeTextWithFeedback(value, value, navigator.clipboard, {
      onSuccess: () => toast.success("Value copied to clipboard"),
      onError: () => toast.error("Failed to copy value"),
    });
  };

  const wrapFilterableCell = (col: string, rawValue: string, content: ReactNode) => {
    if ((!onFilterByValue && !onGroupBy) || !rawValue || !isLqlIdentifier(col)) {
      return content;
    }

    const triggerActionOnKey = (action: () => void) => (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.stopPropagation();
        action();
      }
    };

    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          onClick={(e) => e.stopPropagation()}
          aria-label={`Filter actions for ${col} ${rawValue}`}
          className="inline-flex items-center max-w-full rounded px-1 -mx-1 text-left transition-colors hover:bg-primary/10 aria-expanded:bg-primary/15 aria-expanded:ring-2 aria-expanded:ring-primary/50"
        >
          {content}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onClick={(e) => e.stopPropagation()}
          className="w-60 font-sans text-xs"
        >
          {onFilterByValue && (
            <>
              <DropdownMenuItem
                className="text-xs gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  onFilterByValue(col, "=", rawValue);
                }}
                onKeyDown={triggerActionOnKey(() => onFilterByValue(col, "=", rawValue))}
              >
                <Plus className="h-3.5 w-3.5 text-emerald-400" />
                <span className="truncate">
                  Filter <code className="font-mono text-[11px]">{col} = {rawValue}</code>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-xs gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  onFilterByValue(col, "!=", rawValue);
                }}
                onKeyDown={triggerActionOnKey(() => onFilterByValue(col, "!=", rawValue))}
              >
                <Minus className="h-3.5 w-3.5 text-rose-400" />
                <span className="truncate">
                  Exclude <code className="font-mono text-[11px]">{col} != {rawValue}</code>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {onGroupBy && (
            <DropdownMenuItem
              className="text-xs gap-2"
              onClick={(e) => {
                e.stopPropagation();
                onGroupBy(col);
              }}
              onKeyDown={triggerActionOnKey(() => onGroupBy(col))}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="truncate">Group by {col}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="text-xs gap-2"
            onClick={(e) => {
              e.stopPropagation();
              copyCellValue(rawValue);
            }}
            onKeyDown={triggerActionOnKey(() => copyCellValue(rawValue))}
          >
            <Copy className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Copy value</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const renderCellContent = (col: string, val: unknown) => {
    if (val === undefined || val === null) {
      return <span className="text-muted-foreground/40 font-mono text-[11px]">—</span>;
    }

    if (col === "level") {
      const level = String(val).toLowerCase();
      const variant =
        level === "error" || level === "fatal"
          ? "error"
          : level === "warn"
          ? "warning"
          : level === "info"
          ? "info"
          : level === "debug"
          ? "accent"
          : "secondary";

      return wrapFilterableCell(
        col,
        String(val),
        <Badge variant={variant} className="font-mono text-[10px] uppercase px-1.5 py-0">
          {level}
        </Badge>,
      );
    }

    if ((col === "duration_ms" || col.endsWith("_duration_ms")) && typeof val === "number") {
      let colorClass = "text-status-success";
      if (val >= 1000) colorClass = "text-status-error font-semibold";
      else if (val >= 300) colorClass = "text-status-warning";

      const formatted =
        val < 10 ? val.toFixed(2) : Number.isInteger(val) ? val.toFixed(0) : val.toFixed(1);

      return wrapFilterableCell(
        col,
        String(val),
        <span className={`font-mono text-xs ${colorClass}`}>
          {formatted}ms
        </span>,
      );
    }

    if (col === "status_code" || col === "http.status_code" || col === "http_status") {
      const code = Number(val);
      if (isNaN(code) || code === 0) return <span className="text-muted-foreground/40">—</span>;
      const variant =
        code >= 500
          ? "error"
          : code >= 400
          ? "warning"
          : code >= 300
          ? "info"
          : "success";

      return wrapFilterableCell(
        col,
        String(code),
        <Badge variant={variant} className="font-mono text-[10px] px-1.5 py-0">
          {code}
        </Badge>,
      );
    }

    if (col === "service" && typeof val === "object" && val !== null && "name" in val) {
      const name = String((val as { name?: unknown }).name ?? "");
      return (
        <span className="font-mono text-xs truncate max-w-[240px] block" title={name}>
          {name || "—"}
        </span>
      );
    }

    if (col === "trace_id" && typeof val === "string" && val.trim()) {
      return (
        <div className="flex items-center gap-1">
          {wrapFilterableCell(
            col,
            val,
            <span className="font-mono text-[11px] truncate max-w-[90px]" title={val}>
              {val.substring(0, 10)}…
            </span>,
          )}
          {onViewTrace && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onViewTrace(val);
              }}
              title="View Trace Waterfall"
              className="text-primary hover:text-primary-foreground hover:bg-primary p-0.5 rounded transition-colors"
            >
              <GitBranch className="h-3 w-3" />
            </button>
          )}
        </div>
      );
    }

    if (typeof val === "object") {
      return (
        <Badge variant="secondary" className="font-mono text-[10px] bg-muted/60 text-muted-foreground">
          {Array.isArray(val) ? `Array(${val.length})` : "Object"}
        </Badge>
      );
    }

    const str = String(val);
    return wrapFilterableCell(
      col,
      str,
      <span className="font-mono text-xs truncate max-w-[240px] block" title={str}>
        {str}
      </span>,
    );
  };

  const diffSelectedKeys = useMemo(
    () => new Set(selectedForDiff.map((d) => getExploreRowKey(d))),
    [selectedForDiff],
  );

  return (
    <div className="flex flex-col h-full overflow-hidden bg-card border border-border rounded-lg shadow-sm">
      {/* Table Action Bar */}
      <div className="flex items-center justify-between p-2.5 border-b border-border bg-card/70">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            {isError
              ? "Data Grid (Query failed)"
              : isLoading && events.length === 0
              ? "Data Grid (Loading...)"
              : `Data Grid (${events.length} rows)`}
          </span>
          {selectedForDiff.length > 0 && (
            <div className="flex items-center gap-2">
              <Badge variant="accent" className="text-xs gap-1">
                <Split className="h-3 w-3" />
                {selectedForDiff.length}/2 selected for diff
              </Badge>
              {selectedForDiff.length === 1 && (
                <span className="text-[11px] text-muted-foreground">
                  Select 1 more row to compare
                </span>
              )}
              {onClearDiff && (
                <button
                  type="button"
                  onClick={onClearDiff}
                  className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          {isAggregateResult && (
            <Badge variant="secondary" className="text-[11px] font-medium px-2 py-0.5">
              Aggregate
            </Badge>
          )}
          {/* Compact Keyboard Navigation Hint */}
          <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <kbd className="px-1.5 py-0.5 rounded bg-background/60 border border-border font-mono text-[10px] text-foreground/80">
              j/k
            </kbd>
            <span>Navigate</span>
            <span className="opacity-40" aria-hidden="true">·</span>
            <kbd className="px-1.5 py-0.5 rounded bg-background/60 border border-border font-mono text-[10px] text-foreground/80">
              Enter
            </kbd>
            <span>Inspect</span>
          </div>

          {/* Column Visibility Selector */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                // eslint-disable-next-line jsx-a11y/control-has-associated-label -- Base UI render prop receives text children from DropdownMenuTrigger
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                  title="Sparse fields discovered across all loaded rows"
                />
              }
            >
              <Columns className="h-3.5 w-3.5" />
              Columns ({visibleColumns.length} of {allColumns.length})
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 max-h-80 overflow-y-auto">
              <DropdownMenuLabel className="text-xs">Toggle Columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {hasCustomColumns && (
                <>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.preventDefault();
                      resetColumns();
                    }}
                    className="text-xs flex items-center gap-1.5 text-primary cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset columns</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              {allColumns.map((col) => (
                <DropdownMenuItem
                  key={col}
                  onClick={(e) => {
                    e.preventDefault();
                    toggleColumn(col);
                  }}
                  className="text-xs font-mono flex items-center justify-between cursor-pointer"
                >
                  <span>{col}</span>
                  <input
                    type="checkbox"
                    checked={visibleColumns.includes(col)}
                    onChange={() => {}}
                    className="rounded text-primary h-3.5 w-3.5 pointer-events-none"
                  />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Virtualized Table Container */}
      <div
        ref={scrollContainerRef}
        tabIndex={0}
        onScroll={handleScroll}
        data-testid="event-data-grid-scroll"
        className="flex-1 overflow-auto relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <table className="w-full caption-bottom text-sm font-mono">
          <TableHeader
            ref={headerRef}
            className="sticky top-0 bg-muted z-10"
          >
            <TableRow className="border-b border-border/80 hover:bg-transparent">
              {onToggleDiffSelect && (
                <TableHead className="w-8 px-2 text-center text-xs">#</TableHead>
              )}
              {visibleColumns.map((col) => {
                const isSorted = effectiveSortColumn === col;

                return (
                  <SortableTableHead
                    key={col}
                    sortDirection={isSorted ? sortDirection : false}
                    onSort={() => handleSort(col)}
                    className="p-0 text-xs font-semibold select-none"
                    buttonClassName={`gap-1 h-10 px-2 rounded-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary focus-visible:ring-offset-0 ${
                      isSorted
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span>{col}</span>
                    {isSorted ? (
                      sortDirection === "asc" ? (
                        <ArrowUp className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
                      ) : (
                        <ArrowDown className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 opacity-40 shrink-0" aria-hidden="true" />
                    )}
                  </SortableTableHead>
                );
              })}
              <TableHead className="w-16 text-right text-xs">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isError ? (
              <TableRow>
                <TableCell
                  colSpan={totalColSpan}
                  className="text-center py-12"
                >
                  <div className="flex flex-col items-center gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-status-error font-semibold">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Query failed</span>
                    </div>
                    <p className="font-mono text-muted-foreground max-w-lg">
                      {errorMessage || "Unable to load query results. Check the query and retry."}
                    </p>
                    {onRetry && (
                      <Button variant="outline" size="sm" onClick={onRetry} className="h-7 text-xs gap-1.5 mt-1">
                        <RefreshCw className="h-3 w-3" />
                        Retry query
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : isLoading && totalRows === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={totalColSpan}
                  className="text-center py-12 text-xs text-muted-foreground"
                >
                  <div className="inline-flex items-center gap-2">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                    <span>Running query...</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : totalRows === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={totalColSpan}
                  className="text-center py-12 text-xs text-muted-foreground"
                >
                  No events found matching current query.
                </TableCell>
              </TableRow>
            ) : (
              <>
                {topSpacerHeight > 0 && (
                  <tr aria-hidden="true" data-spacer="top">
                    <td
                      aria-hidden="true"
                      colSpan={totalColSpan}
                      style={{ height: topSpacerHeight, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {visibleRows.map((evt, offset) => {
                  const idx = startIndex + offset;
                  const eventId = getEventRowId(evt, idx);
                  const rowKey = getExploreRowKey(evt);
                  const stableKey = getStableRowKey(evt);
                  const isSelected = selectedEventKey
                    ? selectedEventKey === rowKey
                    : Boolean(
                        selectedEventId &&
                          (selectedEventId === stableKey || selectedEventId === eventId),
                      );
                  const isFocused = idx === activeFocusedIndex;
                  const isDiffSelected = diffSelectedKeys.has(rowKey);

                  return (
                    <TableRow
                      key={`${rowKey}:${idx}`}
                      ref={(el) => {
                        if (el) {
                          rowRefs.current.set(idx, el);
                        } else {
                          rowRefs.current.delete(idx);
                        }
                      }}
                      tabIndex={isFocused ? 0 : -1}
                      aria-selected={isSelected || isFocused}
                      data-row-index={idx}
                      style={{ height: ROW_HEIGHT }}
                      onFocus={() => setFocusedIndex(idx)}
                      onKeyDown={(e) => handleRowKeyDown(e, evt, idx)}
                      onClick={() => {
                        setFocusedIndex(idx);
                        onSelectEvent(evt);
                      }}
                      className={`h-9 cursor-pointer transition-colors border-b border-border/40 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-primary focus:bg-primary/10 ${
                        isSelected
                          ? "bg-primary/15 border-l-2 border-l-primary hover:bg-primary/20"
                          : isDiffSelected
                          ? "bg-purple-500/10 hover:bg-purple-500/15"
                          : "hover:bg-accent/40"
                      }`}
                    >
                      {onToggleDiffSelect && (
                        <TableCell className="px-2 py-1 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label="Select event for diff"
                            checked={isDiffSelected}
                            onChange={() => onToggleDiffSelect(evt)}
                            className="rounded text-primary h-3.5 w-3.5 cursor-pointer"
                          />
                        </TableCell>
                      )}

                      {visibleColumns.map((col) => {
                        const rawValue = (evt as Record<string, unknown>)[col];
                        const filterValue = getFilterableScalarValue(col, rawValue);
                        return (
                          <TableCell key={col} className="py-1.5 px-3 group/cell">
                            <div className="inline-flex items-center gap-1.5 max-w-full">
                              <div className="min-w-0">
                                {renderCellContent(col, rawValue)}
                              </div>
                              {filterValue !== null && onFilterByValue && (
                                <span className="opacity-0 group-hover/cell:opacity-100 focus-within:opacity-100 inline-flex items-center gap-0.5 shrink-0 transition-opacity">
                                  <button
                                    type="button"
                                    title={`Include ${col} = ${filterValue}`}
                                    aria-label={`Include ${col} = ${filterValue}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onFilterByValue(col, "=", filterValue);
                                    }}
                                    className="h-4 w-4 rounded bg-background/90 border border-border hover:border-status-success-border hover:bg-status-success-surface text-status-success flex items-center justify-center transition-colors"
                                  >
                                    <Plus className="h-2.5 w-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title={`Exclude ${col} != ${filterValue}`}
                                    aria-label={`Exclude ${col} != ${filterValue}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onFilterByValue(col, "!=", filterValue);
                                    }}
                                    className="h-4 w-4 rounded bg-background/90 border border-border hover:border-status-error-border hover:bg-status-error-surface text-status-error flex items-center justify-center transition-colors"
                                  >
                                    <Minus className="h-2.5 w-2.5" />
                                  </button>
                                </span>
                              )}
                            </div>
                          </TableCell>
                        );
                      })}

                      <TableCell className="py-1.5 px-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={(e) => copyEventJson(evt, e, idx)}
                            title="Copy JSON"
                            aria-label="Copy JSON"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                          >
                            {copiedId === eventId ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onSelectEvent(evt)}
                            title="Inspect Event"
                            aria-label="Inspect Event"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                          >
                            <Eye className="h-3 w-3" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true" data-spacer="bottom">
                    <td
                      aria-hidden="true"
                      colSpan={totalColSpan}
                      style={{ height: bottomSpacerHeight, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
              </>
            )}
          </TableBody>
        </table>
      </div>
    </div>
  );
});
