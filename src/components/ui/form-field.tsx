import * as React from "react"
import { AlertCircle } from "lucide-react"
import { cn } from "@/lib/cn"

export interface FieldMessageProps extends React.HTMLAttributes<HTMLParagraphElement> {
  variant?: "error" | "hint"
  showIcon?: boolean
}

/**
 * Inline field validation message or helper description.
 * Error variant uses role="alert" so validation failures are announced immediately.
 */
const FieldMessage = React.forwardRef<HTMLParagraphElement, FieldMessageProps>(
  ({ variant = "error", showIcon = variant === "error", className, children, ...props }, ref) => {
    if (!children) return null

    if (variant === "hint") {
      return (
        <p
          ref={ref}
          className={cn("text-[11px] text-muted-foreground", className)}
          {...props}
        >
          {children}
        </p>
      )
    }

    return (
      <p
        ref={ref}
        role="alert"
        aria-live="assertive"
        className={cn(
          "flex items-start gap-1.5 text-xs text-destructive leading-snug",
          className
        )}
        {...props}
      >
        {showIcon && (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-destructive" aria-hidden="true" />
        )}
        <span>{children}</span>
      </p>
    )
  }
)
FieldMessage.displayName = "FieldMessage"

export interface FormFieldControlProps {
  id: string
  "aria-invalid"?: "true"
  "aria-describedby"?: string
  "aria-required"?: "true"
}

export interface FormFieldProps {
  label: React.ReactNode
  id?: string
  description?: React.ReactNode
  error?: React.ReactNode
  required?: boolean
  srOnlyLabel?: boolean
  className?: string
  labelClassName?: string
  children:
    | React.ReactElement<Record<string, unknown>>
    | ((controlProps: FormFieldControlProps) => React.ReactNode)
}

/**
 * Accessible form field wrapper linking <label>, control, helper description,
 * and inline role="alert" error message via unique IDs (ARIA21, ARIA1, G83, G85, SCR32).
 */
export function FormField({
  label,
  id: providedId,
  description,
  error,
  required = false,
  srOnlyLabel = false,
  className,
  labelClassName,
  children,
}: FormFieldProps) {
  const generatedId = React.useId()
  const controlId = providedId ?? generatedId
  const descriptionId = description ? `${controlId}-description` : undefined
  const errorId = error ? `${controlId}-error` : undefined

  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined

  const controlProps: FormFieldControlProps = {
    id: controlId,
    "aria-invalid": error ? "true" : undefined,
    "aria-describedby": describedBy,
    "aria-required": required ? "true" : undefined,
  }

  let control: React.ReactNode
  if (typeof children === "function") {
    control = children(controlProps)
  } else if (React.isValidElement<Record<string, unknown>>(children)) {
    const existingDescribedBy =
      typeof children.props["aria-describedby"] === "string"
        ? children.props["aria-describedby"]
        : undefined
    const mergedDescribedBy =
      [existingDescribedBy, describedBy].filter(Boolean).join(" ") || undefined

    control = React.cloneElement(children, {
      ...controlProps,
      "aria-describedby": mergedDescribedBy,
    })
  } else {
    control = children
  }

  return (
    <div className={cn("space-y-1.5", className)}>
      <label
        htmlFor={controlId}
        className={cn(
          "block text-xs font-medium text-muted-foreground uppercase tracking-wider",
          srOnlyLabel && "sr-only",
          labelClassName
        )}
      >
        {label}
      </label>
      {control}
      {error && <FieldMessage id={errorId}>{error}</FieldMessage>}
      {description && (
        <FieldMessage id={descriptionId} variant="hint">
          {description}
        </FieldMessage>
      )}
    </div>
  )
}

export { FieldMessage }
