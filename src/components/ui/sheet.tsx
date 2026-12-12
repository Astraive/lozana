import * as React from "react"
import { Dialog } from "@base-ui/react"
import { cn } from "@/lib/cn"

interface SheetProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: Dialog.Root.Props["modal"]
  children: React.ReactNode
}

function Sheet({ open, defaultOpen = false, onOpenChange, modal = true, children }: SheetProps) {
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      onOpenChange?.(nextOpen)
    },
    [onOpenChange],
  )

  return (
    <Dialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? handleOpenChange : undefined}
      modal={modal}
    >
      {children}
    </Dialog.Root>
  )
}

/**
 * Composes the sheet's open/close side effect with a consumer-supplied `onClick`.
 *
 * Spread button props *before* the returned handler so a caller's `onClick`
 * cannot silently replace the open/close behavior.
 */
export function composeSheetClickHandler(
  onOpen: () => void,
  onClick?: React.MouseEventHandler<HTMLButtonElement>,
): React.MouseEventHandler<HTMLButtonElement> {
  return (event) => {
    onClick?.(event)
    if (!event.defaultPrevented) {
      onOpen()
    }
  }
}

type BaseUIMouseEvent = React.MouseEvent<HTMLButtonElement> & {
  preventBaseUIHandler?: () => void
}

interface SheetTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

const SHEET_TRIGGER_FOCUS_CLASSES =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

const SheetTrigger = React.forwardRef<HTMLButtonElement, SheetTriggerProps>(
  ({ children, asChild, className, onClick, type, "aria-haspopup": ariaHasPopup, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<{
        onClick?: React.MouseEventHandler<HTMLButtonElement>
        className?: string
        type?: React.ButtonHTMLAttributes<HTMLButtonElement>["type"]
        "aria-haspopup"?: React.AriaAttributes["aria-haspopup"]
        ref?: React.Ref<HTMLButtonElement>
        [key: string]: unknown
      }>
      const childProps = child.props
      const renderElement = React.cloneElement(child, {
        className: undefined,
        onClick: undefined,
      })

      const handleClick = (event: BaseUIMouseEvent) => {
        childProps.onClick?.(event)
        onClick?.(event)
        if (event.defaultPrevented) {
          event.preventBaseUIHandler?.()
        }
      }

      return (
        <Dialog.Trigger
          ref={ref}
          render={renderElement}
          type={type ?? childProps.type ?? "button"}
          aria-haspopup={ariaHasPopup ?? childProps["aria-haspopup"] ?? "dialog"}
          className={cn(SHEET_TRIGGER_FOCUS_CLASSES, childProps.className, className)}
          {...props}
          onClick={handleClick}
        />
      )
    }

    const handleClick = (event: BaseUIMouseEvent) => {
      onClick?.(event)
      if (event.defaultPrevented) {
        event.preventBaseUIHandler?.()
      }
    }

    return (
      <Dialog.Trigger
        ref={ref}
        type={type ?? "button"}
        aria-haspopup={ariaHasPopup ?? "dialog"}
        className={cn(SHEET_TRIGGER_FOCUS_CLASSES, className)}
        {...props}
        onClick={handleClick}
      >
        {children}
      </Dialog.Trigger>
    )
  },
)
SheetTrigger.displayName = "SheetTrigger"

type SheetSide = "top" | "bottom" | "left" | "right"

interface SheetContentProps
  extends Omit<React.ComponentPropsWithoutRef<typeof Dialog.Popup>, "className"> {
  side?: SheetSide
  className?: string
}

const sideStyles: Record<SheetSide, string> = {
  top: "inset-x-0 top-0 border-b data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-top data-[closed]:slide-out-to-top",
  bottom: "inset-x-0 bottom-0 border-t data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-bottom data-[closed]:slide-out-to-bottom",
  left: "inset-y-0 left-0 h-full w-3/4 border-r data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-left data-[closed]:slide-out-to-left sm:max-w-sm",
  right: "inset-y-0 right-0 h-full w-3/4 border-l data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-right data-[closed]:slide-out-to-right sm:max-w-sm",
}

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  ({ className, side = "right", children, ...props }, ref) => (
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm data-[open]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[open]:fade-in-0" />
      <Dialog.Popup
        ref={ref}
        className={cn(
          "fixed z-50 gap-4 border-border bg-card p-6 shadow-lg shadow-primary/5 transition ease-in-out",
          sideStyles[side],
          className,
        )}
        {...props}
      >
        {children}
        <Dialog.Close className="absolute right-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-md opacity-70 transition-opacity hover:bg-muted/50 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
            aria-hidden="true"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
          <span className="sr-only">Close</span>
        </Dialog.Close>
      </Dialog.Popup>
    </Dialog.Portal>
  ),
)
SheetContent.displayName = "SheetContent"

function SheetHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col space-y-2 text-center sm:text-left", className)} {...props} />
}

function SheetTitle({
  className,
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof Dialog.Title>, "className"> & {
  className?: string
}) {
  return (
    <Dialog.Title
      className={cn("text-sm font-semibold leading-none text-foreground uppercase tracking-wider", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof Dialog.Description>, "className"> & {
  className?: string
}) {
  return (
    <Dialog.Description
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
}

const SheetClose = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
  ({ children, className, onClick, type, ...props }, ref) => {
    const handleClick = (event: BaseUIMouseEvent) => {
      onClick?.(event)
      if (event.defaultPrevented) {
        event.preventBaseUIHandler?.()
      }
    }

    return (
      <Dialog.Close
        ref={ref}
        type={type ?? "button"}
        className={className}
        {...props}
        onClick={handleClick}
      >
        {children}
      </Dialog.Close>
    )
  },
)
SheetClose.displayName = "SheetClose"

export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetClose }
