import * as React from "react"
import { Dialog } from "@base-ui/react"
import { cn } from "@/lib/cn"

const TRIGGER_FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

interface SheetProps
  extends Omit<React.ComponentPropsWithoutRef<typeof Dialog.Root>, "onOpenChange"> {
  onOpenChange?: (open: boolean) => void
}

function Sheet({ onOpenChange, ...props }: SheetProps) {
  return (
    <Dialog.Root
      {...props}
      onOpenChange={onOpenChange ? (nextOpen) => onOpenChange(nextOpen) : undefined}
    />
  )
}

interface SheetTriggerProps
  extends Omit<React.ComponentProps<typeof Dialog.Trigger>, "className"> {
  className?: string
}

function SheetTrigger({
  className,
  onClick,
  type,
  "aria-haspopup": ariaHasPopup,
  ref,
  ...props
}: SheetTriggerProps) {
  return (
    <Dialog.Trigger
      ref={ref}
      {...props}
      type={type ?? "button"}
      aria-haspopup={ariaHasPopup ?? "dialog"}
      className={cn(TRIGGER_FOCUS_CLASS, className)}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) {
          event.preventBaseUIHandler()
        }
      }}
    />
  )
}

type SheetSide = "top" | "bottom" | "left" | "right"

interface SheetContentProps
  extends Omit<React.ComponentProps<typeof Dialog.Popup>, "className"> {
  side?: SheetSide
  className?: string
}

const sideStyles: Record<SheetSide, string> = {
  top: "inset-x-0 top-0 border-b data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-top data-[closed]:slide-out-to-top",
  bottom: "inset-x-0 bottom-0 border-t data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-bottom data-[closed]:slide-out-to-bottom",
  left: "inset-y-0 left-0 h-full w-3/4 border-r data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-left data-[closed]:slide-out-to-left sm:max-w-sm",
  right: "inset-y-0 right-0 h-full w-3/4 border-l data-[open]:animate-in data-[closed]:animate-out data-[open]:slide-in-from-right data-[closed]:slide-out-to-right sm:max-w-sm",
}

function SheetContent({
  className,
  side = "right",
  children,
  ref,
  ...props
}: SheetContentProps) {
  return (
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
  )
}

function SheetHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col space-y-2 text-center sm:text-left", className)} {...props} />
}

function SheetTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Dialog.Title>, "className"> & {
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
}: Omit<React.ComponentProps<typeof Dialog.Description>, "className"> & {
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

interface SheetCloseProps
  extends Omit<React.ComponentProps<typeof Dialog.Close>, "className"> {
  className?: string
}

function SheetClose({ className, onClick, ref, ...props }: SheetCloseProps) {
  return (
    <Dialog.Close
      ref={ref}
      {...props}
      type={props.type ?? "button"}
      className={className}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) {
          event.preventBaseUIHandler()
        }
      }}
    />
  )
}

export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetClose }
