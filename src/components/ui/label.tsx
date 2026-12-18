import * as React from "react"

import { cn } from "@/lib/cn"

export interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  /** Visually hide the label while keeping it accessible to screen readers. */
  srOnly?: boolean
}

const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, srOnly = false, htmlFor, ...props }, ref) => {
    return (
      <label
        ref={ref}
        htmlFor={htmlFor}
        className={cn(
          srOnly
            ? "sr-only"
            : "text-xs font-medium text-muted-foreground leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
          className
        )}
        {...props}
      />
    )
  }
)
Label.displayName = "Label"

export { Label }
