import { cn } from "@/lib/cn";

export interface PanelTableColumn {
  key: string;
  label: string;
  align?: "left" | "right";
}

export interface PanelTableData {
  caption: string;
  columns: PanelTableColumn[];
  rows: Record<string, string | number>[];
}

interface ViewModeToggleProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  ariaLabel?: string;
  className?: string;
}

export function ViewModeToggle<T extends string>({
  value,
  onChange,
  options,
  ariaLabel = "View mode",
  className,
}: ViewModeToggleProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center p-0.5 rounded-md bg-background/80 border border-border",
        className,
      )}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(opt.value)}
            className={cn(
              "px-2 py-0.5 rounded text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-muted text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface ChartDataTableProps {
  table: PanelTableData;
  className?: string;
}

export function ChartDataTable({ table, className }: ChartDataTableProps) {
  if (table.rows.length === 0) {
    return (
      <div className={cn("flex-1 flex items-center justify-center text-xs text-muted-foreground p-4", className)}>
        No tabular data available.
      </div>
    );
  }

  return (
    <div className={cn("w-full overflow-auto rounded-lg border border-border bg-background/60", className)}>
      <table className="w-full text-left border-collapse">
        <caption className="sr-only">{table.caption}</caption>
        <thead>
          <tr className="border-b border-border bg-muted/30">
            {table.columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={cn(
                  "py-2 px-3 text-[11px] font-mono font-medium text-muted-foreground whitespace-nowrap",
                  col.align === "right" && "text-right",
                )}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60 font-mono text-xs">
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="hover:bg-muted/20 transition-colors">
              {table.columns.map((col) => (
                <td
                  key={col.key}
                  className={cn(
                    "py-2 px-3 text-foreground whitespace-nowrap",
                    col.align === "right" && "text-right tabular-nums",
                  )}
                >
                  {row[col.key] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
