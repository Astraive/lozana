import * as React from "react"

import { cn } from "@/lib/cn"

type SelectAccessibleNameProps =
  | { id: string; "aria-label"?: string; "aria-labelledby"?: string }
  | { id?: string; "aria-label": string; "aria-labelledby"?: string }
  | { id?: string; "aria-label"?: string; "aria-labelledby": string }

export type SelectProps = Omit<
  React.SelectHTMLAttributes<HTMLSelectElement>,
  "id" | "aria-label" | "aria-labelledby"
> &
  SelectAccessibleNameProps

const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => {
    return (
      <select
        ref={ref}
        className={cn(
          "h-9 rounded-md border border-input bg-background px-2 text-xs shadow-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      >
        {children}
      </select>
    )
  }
)
Select.displayName = "Select"

export { Select }
