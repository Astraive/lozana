import * as React from "react"

import { Button, type ButtonProps } from "@/components/ui/button"

export interface IconButtonProps
  extends Omit<ButtonProps, "aria-label" | "aria-pressed"> {
  /** Required accessible name for screen readers (mapped to aria-label). */
  label: string
  /** Optional toggle state for screen readers (mapped to aria-pressed). */
  pressed?: boolean
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, pressed, title, type = "button", children, ...props }, ref) => {
    const decoratedChildren = React.Children.map(children, (child) => {
      if (React.isValidElement<Record<string, unknown>>(child)) {
        return React.cloneElement(child, { "aria-hidden": true })
      }
      return child
    })

    return (
      <Button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        title={title ?? label}
        {...props}
      >
        {decoratedChildren}
      </Button>
    )
  }
)
IconButton.displayName = "IconButton"

export { IconButton }
