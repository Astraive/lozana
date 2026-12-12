import * as React from "react"

import { cn } from "@/lib/cn"
import { Label } from "@/components/ui/label"

export interface FormFieldControlProps {
  id: string
  "aria-describedby"?: string
}

export interface FormFieldProps {
  /** Visible or screen-reader-only label text/content. */
  label: React.ReactNode
  /** Optional explicit id for the control; defaults to React.useId(). */
  id?: string
  /** Visually hide the label for compact toolbars while preserving programmatic association. */
  srOnly?: boolean
  /** Render label and control inline (e.g. VariableBar). */
  inline?: boolean
  /** Optional helper/description text wired via aria-describedby. */
  description?: React.ReactNode
  /** Optional className for the outer wrapper. */
  className?: string
  /** Optional className for the Label element. */
  labelClassName?: string
  /** Optional className for the description element. */
  descriptionClassName?: string
  /** Control element or render function receiving `{ id, "aria-describedby" }`. */
  children:
    | React.ReactElement<{ id?: string; "aria-describedby"?: string }>
    | ((controlProps: FormFieldControlProps) => React.ReactNode)
}

function FormField({
  label,
  id,
  srOnly = false,
  inline = false,
  description,
  className,
  labelClassName,
  descriptionClassName,
  children,
}: FormFieldProps) {
  const generatedId = React.useId()
  const fieldId = id ?? generatedId
  const descriptionId = description ? `${fieldId}-description` : undefined

  const controlProps: FormFieldControlProps = {
    id: fieldId,
    ...(descriptionId ? { "aria-describedby": descriptionId } : {}),
  }

  let control: React.ReactNode
  if (typeof children === "function") {
    control = children(controlProps)
  } else if (React.isValidElement(children)) {
    const existingDescribedBy = children.props["aria-describedby"]
    const mergedDescribedBy = [existingDescribedBy, descriptionId]
      .filter(Boolean)
      .join(" ") || undefined

    control = React.cloneElement(children, {
      id: children.props.id ?? fieldId,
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
          : !srOnly && "space-y-1.5",
        className
      )}
    >
      <Label htmlFor={fieldId} srOnly={srOnly} className={labelClassName}>
        {label}
      </Label>
      {control}
      {description && (
        <p
          id={descriptionId}
          className={cn("text-[11px] text-muted-foreground", descriptionClassName)}
        >
          {description}
        </p>
      )}
    </div>
  )
}

export { FormField }
