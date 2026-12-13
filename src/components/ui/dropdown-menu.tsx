import * as React from "react"
import { Menu } from "@base-ui/react"
import { cn } from "@/lib/cn"

const TRIGGER_FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

type DropdownMenuProps = React.ComponentPropsWithoutRef<typeof Menu.Root>

function DropdownMenu({ children, ...props }: DropdownMenuProps) {
  return <Menu.Root {...props}>{children}</Menu.Root>
}

interface DropdownMenuTriggerProps
  extends Omit<React.ComponentProps<typeof Menu.Trigger>, "className"> {
  className?: string
}

function DropdownMenuTrigger({
  className,
  children,
  onClick,
  ref,
  ...props
}: DropdownMenuTriggerProps) {
  return (
    <Menu.Trigger
      ref={ref}
      {...props}
      type={props.type ?? "button"}
      className={cn(TRIGGER_FOCUS_CLASS, className)}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) {
          event.preventBaseUIHandler()
        }
      }}
    >
      {children}
    </Menu.Trigger>
  )
}

interface DropdownMenuContentProps extends React.ComponentProps<"div"> {
  align?: "start" | "center" | "end"
  sideOffset?: number
  finalFocus?: React.ComponentPropsWithoutRef<typeof Menu.Popup>["finalFocus"]
}

function DropdownMenuContent({
  className,
  align = "center",
  sideOffset = 4,
  finalFocus,
  children,
  ref,
  ...props
}: DropdownMenuContentProps) {
  return (
    <Menu.Portal>
      <Menu.Positioner align={align} sideOffset={sideOffset} className="z-50">
        <Menu.Popup
          ref={ref}
          finalFocus={finalFocus}
          className={cn(
            "z-50 min-w-[8rem] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md shadow-primary/5 outline-none data-[open]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[open]:fade-in-0 data-[closed]:zoom-out-95 data-[open]:zoom-in-95",
            className
          )}
          {...props}
        >
          <Menu.Group>{children}</Menu.Group>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  )
}

interface DropdownMenuItemProps
  extends Omit<React.ComponentProps<typeof Menu.Item>, "className"> {
  className?: string
  inset?: boolean
}

function DropdownMenuItem({
  className,
  inset,
  children,
  ref,
  ...props
}: DropdownMenuItemProps) {
  return (
    <Menu.Item
      ref={ref}
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-primary/10 hover:text-primary data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary focus-visible:bg-primary/10 focus-visible:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0",
        inset && "pl-8",
        className
      )}
      {...props}
    >
      {children}
    </Menu.Item>
  )
}

function DropdownMenuSeparator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <Menu.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { inset?: boolean }) {
  return (
    <Menu.GroupLabel
      className={cn(
        "px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground",
        inset && "pl-8",
        className
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
}
