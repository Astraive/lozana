import * as React from "react"
import { Menu, mergeProps } from "@base-ui/react"
import { cn } from "@/lib/cn"

const TRIGGER_FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

type DropdownMenuProps = React.ComponentPropsWithoutRef<typeof Menu.Root>

function DropdownMenu({ children, ...props }: DropdownMenuProps) {
  return <Menu.Root {...props}>{children}</Menu.Root>
}

interface DropdownMenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

/**
 * Compose a consumer-provided `onClick` with the internal open/close toggle.
 *
 * The consumer handler runs first; if it calls `preventDefault()` the toggle is
 * skipped. Keeping this in a dedicated helper both prevents a supplied
 * `onClick` from silently replacing the toggle through prop spreading and
 * makes the composition independently testable without a DOM.
 */
export function composeTriggerClick(
  onClick: React.MouseEventHandler<HTMLButtonElement> | undefined,
  toggle: () => void
): React.MouseEventHandler<HTMLButtonElement> {
  return (event) => {
    onClick?.(event)
    if (!event.defaultPrevented) toggle()
  }
}

function applyRef<T>(ref: React.Ref<T> | undefined, node: T | null) {
  if (typeof ref === "function") ref(node)
  else if (ref) (ref as React.MutableRefObject<T | null>).current = node
}

const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  ({ className, children, asChild, onClick, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<{
        onClick?: React.MouseEventHandler<HTMLButtonElement>
        ref?: React.Ref<HTMLButtonElement>
        className?: string
        "aria-haspopup"?: React.AriaAttributes["aria-haspopup"]
        type?: React.ButtonHTMLAttributes<HTMLButtonElement>["type"]
        [key: string]: unknown
      }>
      const {
        onClick: childOnClick,
        ref: childRef,
        className: childClassName,
        ...restChildProps
      } = child.props

      return (
        <Menu.Trigger
          {...props}
          render={(triggerProps) => {
            const {
              className: triggerClassName,
              ref: baseUiRef,
              onClick: baseUiOnClick,
              ...restTriggerProps
            } = triggerProps as React.ButtonHTMLAttributes<HTMLButtonElement> & {
              ref?: React.Ref<HTMLButtonElement>
            }

            const merged = mergeProps(restTriggerProps, restChildProps)

            return React.cloneElement(child, {
              ...merged,
              type: props.type ?? child.props.type ?? "button",
              className: cn(
                TRIGGER_FOCUS_CLASS,
                triggerClassName,
                childClassName,
                className,
              ),
              "aria-haspopup": props["aria-haspopup"] ?? child.props["aria-haspopup"] ?? "menu",
              "aria-expanded": props["aria-expanded"] ?? restTriggerProps["aria-expanded"],
              ref: (node: HTMLButtonElement | null) => {
                applyRef(baseUiRef, node)
                applyRef(ref, node)
                applyRef(childRef, node)
              },
              onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
                composeTriggerClick(
                  (e) => {
                    childOnClick?.(e)
                    onClick?.(e)
                  },
                  () => baseUiOnClick?.(event),
                )(event)
              },
            })
          }}
        />
      )
    }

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
)
DropdownMenuTrigger.displayName = "DropdownMenuTrigger"

interface DropdownMenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "center" | "end"
  sideOffset?: number
  finalFocus?: React.ComponentPropsWithoutRef<typeof Menu.Popup>["finalFocus"]
}

const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  ({ className, align = "center", sideOffset = 4, finalFocus, children, ...props }, ref) => (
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
)
DropdownMenuContent.displayName = "DropdownMenuContent"

interface DropdownMenuItemProps
  extends Omit<React.ComponentPropsWithoutRef<typeof Menu.Item>, "className"> {
  className?: string
  inset?: boolean
}

const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(
  ({ className, inset, children, ...props }, ref) => (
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
)
DropdownMenuItem.displayName = "DropdownMenuItem"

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
