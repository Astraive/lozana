import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/cn"

const statusBannerVariants = cva("border", {
  variants: {
    variant: {
      error: "bg-status-error-surface border-status-error-border",
      warning: "bg-status-warning-surface border-status-warning-border",
      success: "bg-status-success-surface border-status-success-border",
      info: "bg-status-info-surface border-status-info-border",
      accent: "bg-status-accent-surface border-status-accent-border",
    },
    layout: {
      banner: "rounded-lg p-3.5 text-xs",
      strip: "flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-x-0 border-t-0 text-xs",
      card: "w-full max-w-md rounded-xl p-6 text-center shadow-lg font-sans",
    },
  },
  defaultVariants: {
    variant: "error",
    layout: "banner",
  },
})

const statusBannerToneClass: Record<
  NonNullable<VariantProps<typeof statusBannerVariants>["variant"]>,
  string
> = {
  error: "text-status-error",
  warning: "text-status-warning",
  success: "text-status-success",
  info: "text-status-info",
  accent: "text-status-accent",
}

const statusBannerIconBoxClass: Record<
  NonNullable<VariantProps<typeof statusBannerVariants>["variant"]>,
  string
> = {
  error: "bg-status-error-surface border-status-error-border text-status-error",
  warning: "bg-status-warning-surface border-status-warning-border text-status-warning",
  success: "bg-status-success-surface border-status-success-border text-status-success",
  info: "bg-status-info-surface border-status-info-border text-status-info",
  accent: "bg-status-accent-surface border-status-accent-border text-status-accent",
}

export interface StatusBannerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title">,
    VariantProps<typeof statusBannerVariants> {
  icon?: React.ReactNode
  title?: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
}

function StatusBanner({
  className,
  variant = "error",
  layout = "banner",
  role,
  icon,
  title,
  description,
  actions,
  children,
  ...props
}: StatusBannerProps) {
  const resolvedVariant = variant ?? "error"
  const resolvedLayout = layout ?? "banner"
  const resolvedRole =
    role ?? (resolvedVariant === "error" || resolvedVariant === "warning" ? "alert" : "status")
  const toneClass = statusBannerToneClass[resolvedVariant]

  if (resolvedLayout === "card") {
    return (
      <div
        role={resolvedRole}
        className={cn(
          statusBannerVariants({ variant: resolvedVariant, layout: "card" }),
          className,
        )}
        {...props}
      >
        {icon && (
          <div
            className={cn(
              "w-10 h-10 rounded-full border flex items-center justify-center mx-auto mb-3.5",
              statusBannerIconBoxClass[resolvedVariant],
            )}
          >
            {icon}
          </div>
        )}
        {title && (
          <h2 className="text-base font-semibold text-foreground mb-1.5">
            {title}
          </h2>
        )}
        {description && (
          <p className="text-xs text-muted-foreground leading-relaxed mb-4">
            {description}
          </p>
        )}
        {children}
        {actions && (
          <div className="flex items-center justify-center gap-2.5">
            {actions}
          </div>
        )}
      </div>
    )
  }

  if (resolvedLayout === "strip") {
    return (
      <div
        role={resolvedRole}
        className={cn(
          statusBannerVariants({ variant: resolvedVariant, layout: "strip" }),
          className,
        )}
        {...props}
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className={cn("flex-shrink-0", toneClass)}>{icon}</span>}
          {title && <span className={cn("font-medium truncate", toneClass)}>{title}</span>}
          {description}
          {children}
        </div>
        {actions && (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {actions}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      role={resolvedRole}
      className={cn(
        statusBannerVariants({ variant: resolvedVariant, layout: "banner" }),
        className,
      )}
      {...props}
    >
      {(icon || title || description || actions) ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {icon && <span className={cn("mt-0.5 shrink-0", toneClass)}>{icon}</span>}
            <div className="min-w-0 flex-1 space-y-1">
              {title && <p className={cn("font-semibold", toneClass)}>{title}</p>}
              {description && (
                <p className="text-xs text-muted-foreground">{description}</p>
              )}
              {children}
            </div>
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
      ) : (
        children
      )}
    </div>
  )
}

export { StatusBanner, statusBannerVariants }
