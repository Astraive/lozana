import * as React from "react"
import { AlertCircle } from "lucide-react"

import { cn } from "@/lib/cn"
import { Label } from "@/components/ui/label"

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
  /** Visible or screen-reader-only label text/content. */
  label: React.ReactNode
  /** Optional explicit id for the control; defaults to React.useId(). */
  id?: string
  /** Visually hide the label for compact toolbars while preserving programmatic association. */
  srOnly?: boolean
  /** Alias for srOnly to visually hide the label while preserving programmatic association. */
  srOnlyLabel?: boolean
  /** Render label and control inline (e.g. VariableBar). */
  inline?: boolean
  /** Optional helper/description text wired via aria-describedby. */
  description?: React.ReactNode
  /** Optional inline validation error wired via aria-describedby and aria-invalid. */
  error?: React.ReactNode
  /** Mark control as required via aria-required. */
  required?: boolean
  /** Optional className for the outer wrapper. */
  className?: string
  /** Optional className for the Label element. */
  labelClassName?: string
  /** Optional className for the description element. */
  descriptionClassName?: string
  /** Control element or render function receiving FormFieldControlProps. */
  children:
    | React.ReactElement<Record<string, unknown>>
    | ((controlProps: FormFieldControlProps) => React.ReactNode)
}

/**
 * Accessible form field wrapper linking <Label>, control, helper description,
 * and inline role="alert" error message via unique IDs (ARIA21, ARIA1, G83, G85, SCR32).
 */
function FormField({
  label,
  id,
  srOnly = false,
  srOnlyLabel = false,
  inline = false,
  description,
  error,
  required = false,
  className,
  labelClassName,
  descriptionClassName,
  children,
}: FormFieldProps) {
  const generatedId = React.useId()
  const childId =
    React.isValidElement<Record<string, unknown>>(children) &&
    typeof children.props.id === "string" &&
    children.props.id.trim().length > 0
      ? children.props.id
      : undefined
  const fieldId = id ?? childId ?? generatedId
  const hideLabel = srOnly || srOnlyLabel
  const descriptionId = description ? `${fieldId}-description` : undefined
  const errorId = error ? `${fieldId}-error` : undefined
  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined

  const controlProps: FormFieldControlProps = {
    id: fieldId,
    ...(error ? { "aria-invalid": "true" as const } : {}),
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(required ? { "aria-required": "true" as const } : {}),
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
      id: fieldId,
      ...(mergedDescribedBy ? { "aria-describedby": mergedDescribedBy } : {}),
    })
  } else {
    control = children
  }

  return (
    <div
      className={cn(
        inline
          ? "flex items-center gap-1.5"
          : !hideLabel && "space-y-1.5",
        className
      )}
    >
      <Label
        htmlFor={fieldId}
        srOnly={hideLabel}
        className={cn(!inline && !hideLabel && "block", labelClassName)}
      >
        {label}
      </Label>
      {control}
      {error && <FieldMessage id={errorId}>{error}</FieldMessage>}
      {description && (
        <FieldMessage
          id={descriptionId}
          variant="hint"
          className={descriptionClassName}
        >
          {description}
        </FieldMessage>
      )}
    </div>
  )
}

export { FieldMessage, FormField }
