import { useMemo, useState } from "react";
import { PanelWrapper } from "./PanelWrapper";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AlertTriangle, ChevronLeft, ChevronRight, Columns } from "lucide-react";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";
import { getQueryResultCompleteness } from "@/lib/events/pagination";

const TABLE_PANEL_PAGE_SIZE = 50;
const DEFAULT_TABLE_PANEL_COLUMNS = 6;

interface TablePanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
  onRowClick?: (row: Record<string, unknown>) => void;
}

function TablePanelContent({
  data,
  onRowClick,
}: {
  data: QueryResult;
  onRowClick?: (row: Record<string, unknown>) => void;
}) {
  const rows = data.rows;
  const allColumns = useMemo(() => {
    const cols = new Set<string>();
    if (data.columns && data.columns.length > 0) {
      for (const col of data.columns) {
        cols.add(col);
      }
    }
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        cols.add(key);
      }
    }
    return Array.from(cols);
  }, [data.columns, rows]);

  const [selectedColumns, setSelectedColumns] = useState<string[] | null>(null);
  const [page, setPage] = useState(0);

  const visibleCols = useMemo(() => {
    if (allColumns.length <= DEFAULT_TABLE_PANEL_COLUMNS) {
      return allColumns;
    }
    if (selectedColumns !== null) {
      const valid = selectedColumns.filter((col) => allColumns.includes(col));
      if (valid.length > 0) return valid;
    }
    return allColumns.slice(0, DEFAULT_TABLE_PANEL_COLUMNS);
  }, [selectedColumns, allColumns]);

  const totalPages = Math.max(1, Math.ceil(rows.length / TABLE_PANEL_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageStart = safePage * TABLE_PANEL_PAGE_SIZE;
  const pageRows = rows.slice(pageStart, pageStart + TABLE_PANEL_PAGE_SIZE);
  const hasHiddenColumns = allColumns.length > DEFAULT_TABLE_PANEL_COLUMNS;
  const completeness = getQueryResultCompleteness(data);
  const isTruncated = completeness === "truncated";
  const isCompletenessUnknown = completeness === "unknown";

  const toggleColumn = (col: string) => {
    setSelectedColumns((prev) => {
      const validPrev = prev ? prev.filter((c) => allColumns.includes(c)) : [];
      const base = validPrev.length > 0 ? validPrev : visibleCols;
      if (base.includes(col)) {
        if (base.length <= 1) return base;
        return base.filter((c) => c !== col);
      }
      return [...base, col];
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {(hasHiddenColumns || isTruncated || isCompletenessUnknown) && (
        <div className="flex items-center justify-between gap-2 pb-2 mb-1 border-b border-border/50 flex-shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {isTruncated && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-status-warning-surface border border-status-warning-border text-status-warning">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Showing first {rows.length.toLocaleString()} rows (more on server)
              </span>
            )}
            {isCompletenessUnknown && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-status-warning-surface border border-status-warning-border text-status-warning">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Showing {rows.length.toLocaleString()} rows (completeness unknown — may be capped)
              </span>
            )}
          </div>

          {hasHiddenColumns && (
            <DropdownMenu>
              <DropdownMenuTrigger
                // eslint-disable-next-line jsx-a11y/control-has-associated-label -- Base UI render prop receives text children from DropdownMenuTrigger
                render={<Button variant="outline" size="sm" className="h-6 text-[11px] gap-1 px-2" />}
              >
                <Columns className="h-3 w-3" />
                Columns ({visibleCols.length} of {allColumns.length})
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 max-h-72 overflow-y-auto">
                <DropdownMenuLabel className="text-xs flex items-center justify-between">
                  <span>Columns</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedColumns(
                        visibleCols.length === allColumns.length
                          ? allColumns.slice(0, DEFAULT_TABLE_PANEL_COLUMNS)
                          : [...allColumns],
                      )
                    }
                    className="text-[10px] text-primary hover:underline font-normal"
                  >
                    {visibleCols.length === allColumns.length ? "Default (6)" : "Show all"}
                  </button>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {allColumns.map((col) => (
                  <DropdownMenuItem
                    key={col}
                    onClick={(e) => {
                      e.preventDefault();
                      toggleColumn(col);
                    }}
                    className="text-xs font-mono flex items-center justify-between cursor-pointer"
                  >
                    <span className="truncate">{col}</span>
                    <input
                      type="checkbox"
                      checked={visibleCols.includes(col)}
                      onChange={() => {}}
                      className="rounded text-primary h-3.5 w-3.5 pointer-events-none"
                    />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        <Table>
          <TableHeader className="sticky top-0 bg-muted/90 backdrop-blur z-10">
            <TableRow className="border-b border-border/70 hover:bg-transparent">
              {visibleCols.map((col) => (
                <TableHead key={col} className="text-[11px] font-semibold py-1.5 px-2 whitespace-nowrap">
                  {col}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.map((r, idx) => (
              <TableRow
                key={pageStart + idx}
                onActivate={onRowClick ? () => onRowClick(r) : undefined}
                className="border-b border-border/40 hover:bg-accent/40 text-xs"
              >
                {visibleCols.map((col) => {
                  const val = r[col];
                  return (
                    <TableCell key={col} className="py-1.5 px-2 font-mono text-[11px] truncate max-w-[150px]">
                      {col === "level" ? (
                        <Badge
                          variant={
                            String(val) === "error" || String(val) === "fatal"
                              ? "error"
                              : "outline"
                          }
                          className={`text-[9px] uppercase px-1 py-0 ${
                            String(val) === "error" || String(val) === "fatal"
                              ? ""
                              : "text-muted-foreground"
                          }`}
                        >
                          {String(val)}
                        </Badge>
                      ) : val !== undefined && val !== null ? (
                        String(val)
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 mt-1 border-t border-border/50 text-[11px] text-muted-foreground flex-shrink-0">
          <span className="font-mono tabular-nums">
            Showing {(pageStart + 1).toLocaleString()}–{Math.min(pageStart + TABLE_PANEL_PAGE_SIZE, rows.length).toLocaleString()} of{" "}
            {rows.length.toLocaleString()} rows
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(0, Math.min(p, totalPages - 1) - 1))}
              disabled={safePage === 0}
              aria-label="Previous page"
              className="h-6 px-2 text-[11px] gap-0.5"
            >
              <ChevronLeft className="h-3 w-3" />
              Prev
            </Button>
            <span className="font-mono tabular-nums px-1">
              Page {safePage + 1} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages - 1, Math.min(p, totalPages - 1) + 1))}
              disabled={safePage >= totalPages - 1}
              aria-label="Next page"
              className="h-6 px-2 text-[11px] gap-0.5"
            >
              Next
              <ChevronRight className="h-3 w-3" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function TablePanel({ panel, onEdit, onDelete, onDuplicate, onRowClick }: TablePanelProps) {
  return (
    <PanelWrapper panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate}>
      {(data, isLoading) => {
        if (isLoading) {
          return (
            <div className="flex-1 flex items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          );
        }

        if (!data || data.rows.length === 0) {
          const isCompletenessUnknown =
            Boolean(data) && getQueryResultCompleteness(data) === "unknown";
          if (isCompletenessUnknown) {
            return (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-3">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-status-warning-surface border border-status-warning-border text-status-warning text-[11px]">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Showing 0 rows (completeness unknown — response may be incomplete)
                </span>
                <p className="text-xs text-muted-foreground">
                  Collector did not return truncation metadata; matching rows may still exist on the server.
                </p>
              </div>
            );
          }
          return (
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              No tabular data found.
            </div>
          );
        }

        return <TablePanelContent data={data} onRowClick={onRowClick} />;
      }}
    </PanelWrapper>
  );
}
