import * as React from "react"

import { cn } from "@/lib/cn"
import { chainEventHandlers, handleRowActivationKeyDown } from "@/lib/ui-utils"

const Table = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement>
>(({ className, ...props }, ref) => (
  <div
    tabIndex={0}
    className="relative w-full overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
  >
    <table
      ref={ref}
      className={cn("w-full caption-bottom text-sm font-mono", className)}
      {...props}
    />
  </div>
))
Table.displayName = "Table"

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead ref={ref} className={cn("[&_tr]:border-b", className)} {...props} />
))
TableHeader.displayName = "TableHeader"

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    className={cn("[&_tr:last-child]:border-0", className)}
    {...props}
  />
))
TableBody.displayName = "TableBody"

const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn(
      "border-t bg-muted/30 font-medium [&>tr]:last:border-b-0",
      className
    )}
    {...props}
  />
))
TableFooter.displayName = "TableFooter"

interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  onActivate?: () => void
}

const TableRow = React.forwardRef<HTMLTableRowElement, TableRowProps>(
  ({ className, onActivate, onClick, onKeyDown, tabIndex, ...props }, ref) => {
    const isInteractive = Boolean(onActivate)
    const handleClick = isInteractive
      ? chainEventHandlers(onClick, () => onActivate!())
      : onClick
    const handleKeyDown = isInteractive
      ? chainEventHandlers(
          onKeyDown,
          (event: React.KeyboardEvent<HTMLTableRowElement>) => {
            handleRowActivationKeyDown(event, onActivate!)
          }
        )
      : onKeyDown

    return (
      <tr
        ref={ref}
        tabIndex={tabIndex ?? (isInteractive ? 0 : undefined)}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={cn(
          "border-b border-border/50 transition-colors hover:bg-primary/5 data-[state=selected]:bg-primary/10",
          isInteractive &&
            "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          className
        )}
        {...props}
      />
    )
  }
)
TableRow.displayName = "TableRow"

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, scope = "col", ...props }, ref) => (
  <th
    ref={ref}
    scope={scope}
    className={cn(
      "h-10 px-2 text-left align-middle font-semibold text-muted-foreground uppercase tracking-wider text-xs [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
))
TableHead.displayName = "TableHead"

export type TableSortDirection = "asc" | "desc" | false | null | undefined

interface SortableTableHeadProps
  extends Omit<React.ThHTMLAttributes<HTMLTableCellElement>, "onClick"> {
  sortable?: boolean
  sortDirection?: TableSortDirection
  onSort?: React.MouseEventHandler<HTMLButtonElement>
  buttonClassName?: string
}

const SortableTableHead = React.forwardRef<
  HTMLTableCellElement,
  SortableTableHeadProps
>(
  (
    {
      className,
      buttonClassName,
      children,
      sortable = true,
      sortDirection,
      onSort,
      ...props
    },
    ref
  ) => {
    if (!sortable) {
      return (
        <TableHead ref={ref} className={className} {...props}>
          {children}
        </TableHead>
      )
    }

    const ariaSort: React.AriaAttributes["aria-sort"] =
      sortDirection === "asc"
        ? "ascending"
        : sortDirection === "desc"
        ? "descending"
        : "none"

    return (
      <TableHead ref={ref} aria-sort={ariaSort} className={className} {...props}>
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "inline-flex w-full items-center gap-1.5 text-left uppercase tracking-wider cursor-pointer select-none rounded-sm hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
            buttonClassName
          )}
        >
          {children}
        </button>
      </TableHead>
    )
  }
)
SortableTableHead.displayName = "SortableTableHead"

const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn(
      "p-2 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
))
TableCell.displayName = "TableCell"

const TableCaption = React.forwardRef<
  HTMLTableCaptionElement,
  React.HTMLAttributes<HTMLTableCaptionElement>
>(({ className, ...props }, ref) => (
  <caption
    ref={ref}
    className={cn("mt-4 text-sm text-muted-foreground", className)}
    {...props}
  />
))
TableCaption.displayName = "TableCaption"

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  SortableTableHead,
  TableRow,
  TableCell,
  TableCaption,
}
