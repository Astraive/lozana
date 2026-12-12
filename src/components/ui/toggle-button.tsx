import * as React from "react"

import { Button, type ButtonProps } from "@/components/ui/button"

export interface ToggleButtonProps
  extends Omit<ButtonProps, "aria-pressed"> {
  /** Required toggle state for screen readers (mapped to aria-pressed). */
  pressed: boolean
}

const ToggleButton = React.forwardRef<HTMLButtonElement, ToggleButtonProps>(
  ({ pressed, type = "button", ...props }, ref) => {
    return (
      <Button
        ref={ref}
        type={type}
        aria-pressed={pressed}
        {...props}
      />
    )
  }
)
ToggleButton.displayName = "ToggleButton"

export { ToggleButton }
