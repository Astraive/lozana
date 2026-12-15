import * as React from "react"
import { AlertCircle, RefreshCw } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/cn"

export interface AsyncStateCardProps {
  /** "loading" sets role="status" + aria-busy="true"; "error" sets role="alert". */
  state: "loading" | "error"
  /** "card" wraps content in a Card; "inline" renders a bare container. */
  variant?: "card" | "inline"
  /** Visual alignment: centered stack (default) or horizontal banner. */
  layout?: "centered" | "horizontal"
  title?: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  /** Custom decorative icon; wrapped with aria-hidden="true". */
  icon?: React.ReactNode
  className?: string
  contentClassName?: string
  titleClassName?: string
  descriptionClassName?: string
}

/**
 * Shared accessible loading and error state surface.
 * Decorative spinner and warning icons are hidden from assistive technology.
 */
export function AsyncStateCard({
  state,
  variant = "card",
  layout = "centered",
  title,
  description,
  action,
  icon,
  className,
  contentClassName,
  titleClassName,
  descriptionClassName,
}: AsyncStateCardProps) {
  const isLoading = state === "loading"
  const role = isLoading ? "status" : "alert"
  const ariaLive = isLoading ? "polite" : "assertive"

  const renderedIcon = icon ?? (
    isLoading ? (
      <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
    ) : (
      <AlertCircle className="h-7 w-7 text-destructive shrink-0" />
    )
  )

  const body = (
    <>
      <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center">
        {renderedIcon}
      </span>
      <div className={cn(layout === "centered" ? "space-y-1" : "min-w-0")}>
        {title && (
          <p
            className={cn(
              isLoading
                ? "text-sm text-muted-foreground"
                : "text-sm font-semibold text-foreground",
              titleClassName
            )}
          >
            {title}
          </p>
        )}
        {description && (
          <p
            className={cn(
              "text-xs text-muted-foreground",
              layout === "centered" && "max-w-md",
              descriptionClassName
            )}
          >
            {description}
          </p>
        )}
      </div>
      {action}
    </>
  )

  const layoutClasses =
    layout === "horizontal"
      ? "flex items-center gap-3 p-4 text-left"
      : "flex flex-col items-center justify-center gap-3 text-center"

  if (variant === "inline") {
    return (
      <div
        role={role}
        aria-live={ariaLive}
        aria-atomic="true"
        aria-busy={isLoading ? "true" : undefined}
        className={cn(layoutClasses, className, contentClassName)}
      >
        {body}
      </div>
    )
  }

  return (
    <Card
      className={cn(
        "bg-card",
        isLoading ? "border-border" : "border-destructive/40",
        className
      )}
    >
      <CardContent
        role={role}
        aria-live={ariaLive}
        aria-atomic="true"
        aria-busy={isLoading ? "true" : undefined}
        className={cn(layoutClasses, contentClassName)}
      >
        {body}
      </CardContent>
    </Card>
  )
}
