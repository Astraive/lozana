import * as React from "react"
import { cn } from "@/lib/cn"

export type LiveStatusPoliteness = "polite" | "assertive"

export interface LiveStatusProps extends React.HTMLAttributes<HTMLElement> {
  /**
   * "polite" renders role="status" with aria-live="polite" (ARIA22).
   * "assertive" renders role="alert" with aria-live="assertive" (ARIA19).
   */
  politeness?: LiveStatusPoliteness
  /** Whether assistive technologies should announce the entire region on change. */
  atomic?: boolean
  /** Marks the region as busy while async content is loading. */
  busy?: boolean
  /** Visually hide the live region while keeping it perceivable to screen readers. */
  srOnly?: boolean
  /** Semantic container element. Defaults to "div". */
  as?: "div" | "span" | "p"
}

/**
 * Persistent ARIA live region container. Keep this mounted in the DOM before
 * status text changes so Safari VoiceOver, NVDA, and JAWS reliably announce updates.
 */
const LiveStatus = React.forwardRef<HTMLElement, LiveStatusProps>(
  (
    {
      politeness = "polite",
      atomic = true,
      busy = false,
      srOnly = false,
      as = "div",
      className,
      children,
      ...props
    },
    ref
  ) => {
    const Component = as
    const role = politeness === "assertive" ? "alert" : "status"

    return (
      <Component
        ref={ref as React.Ref<never>}
        role={role}
        aria-live={politeness}
        aria-atomic={atomic ? "true" : "false"}
        aria-busy={busy ? "true" : undefined}
        className={cn(srOnly && "sr-only", className)}
        {...props}
      >
        {children}
      </Component>
    )
  }
)
LiveStatus.displayName = "LiveStatus"

export { LiveStatus }
