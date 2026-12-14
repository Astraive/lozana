import * as React from "react"

import { cn } from "@/lib/cn"
import { handleRowActivationKeyDown } from "@/lib/ui-utils"

interface TableProps extends React.ComponentProps<"table"> {
  disableWrapper?: boolean
}

function Table({
  className,
  disableWrapper = false,
  ref,
  ...props
}: TableProps) {
  const table = (
    <table
      ref={ref}
      className={cn("w-full caption-bottom text-sm font-mono", className)}
      {...props}
    />
  )
  if (disableWrapper) {
    return table
  }
  return (
    <div
      tabIndex={0}
      className="relative w-full overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {table}
    </div>
  )
}

function TableHeader({
  className,
  ref,
  ...props
}: React.ComponentProps<"thead">) {
  return (
    <thead ref={ref} className={cn("[&_tr]:border-b", className)} {...props} />
  )
}

function TableBody({
  className,
  ref,
  ...props
}: React.ComponentProps<"tbody">) {
  return (
    <tbody
      ref={ref}
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({
  className,
  ref,
  ...props
}: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      ref={ref}
      className={cn(
        "border-t bg-muted/30 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

interface TableRowProps extends React.ComponentProps<"tr"> {
  onActivate?: () => void
}

function TableRow({
  className,
  onActivate,
  onClick,
  onKeyDown,
  tabIndex,
  ref,
  ...props
}: TableRowProps) {
  const isInteractive = Boolean(onActivate)
  const handleClick = isInteractive
    ? (event: React.MouseEvent<HTMLTableRowElement>) => {
        onClick?.(event)
        onActivate!()
      }
    : onClick
  const handleKeyDown = isInteractive
    ? (event: React.KeyboardEvent<HTMLTableRowElement>) => {
        onKeyDown?.(event)
        handleRowActivationKeyDown(event, onActivate!)
      }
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

function TableHead({
  className,
  scope = "col",
  ref,
  ...props
}: React.ComponentProps<"th">) {
  return (
    <th
      ref={ref}
      scope={scope}
      className={cn(
        "h-10 px-2 text-left align-middle font-semibold text-muted-foreground uppercase tracking-wider text-xs [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

export type TableSortDirection = "asc" | "desc" | false | null | undefined

interface SortableTableHeadProps
  extends Omit<React.ComponentProps<"th">, "onClick"> {
  sortable?: boolean
  sortDirection?: TableSortDirection
  onSort?: React.MouseEventHandler<HTMLButtonElement>
  buttonClassName?: string
}

function SortableTableHead({
  className,
  buttonClassName,
  children,
  sortable = true,
  sortDirection,
  onSort,
  ref,
  ...props
}: SortableTableHeadProps) {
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

function TableCell({ className, ref, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      ref={ref}
      className={cn(
        "p-2 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ref,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      ref={ref}
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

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
