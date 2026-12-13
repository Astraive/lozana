import * as React from "react"
import { Tabs as BaseTabs } from "@base-ui/react"

import { cn } from "@/lib/cn"

interface TabsProps
  extends Omit<
    React.ComponentProps<typeof BaseTabs.Root>,
    "value" | "defaultValue" | "onValueChange" | "className"
  > {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  className?: string
}

function Tabs({
  value,
  defaultValue,
  onValueChange,
  className,
  ref,
  ...props
}: TabsProps) {
  return (
    <BaseTabs.Root
      ref={ref}
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange
          ? (nextValue) => {
              if (nextValue != null) {
                onValueChange(String(nextValue))
              }
            }
          : undefined
      }
      className={cn("", className)}
      {...props}
    />
  )
}

interface TabsListProps
  extends Omit<React.ComponentProps<typeof BaseTabs.List>, "className"> {
  className?: string
}

function TabsList({ className, activateOnFocus = true, ref, ...props }: TabsListProps) {
  return (
    <BaseTabs.List
      ref={ref}
      activateOnFocus={activateOnFocus}
      className={cn(
        "inline-flex h-9 items-center justify-center rounded-lg bg-muted/50 p-1 text-muted-foreground border border-border/50",
        className
      )}
      {...props}
    />
  )
}

interface TabsTriggerProps
  extends Omit<React.ComponentProps<typeof BaseTabs.Tab>, "value" | "className"> {
  value: string
  className?: string
}

function TabsTrigger({
  className,
  value,
  type: _type,
  role: _role,
  "aria-selected": _ariaSelected,
  ref,
  ...props
}: TabsTriggerProps) {
  void _type
  void _role
  void _ariaSelected
  return (
    <BaseTabs.Tab
      ref={ref}
      value={value}
      className={(state) =>
        cn(
          "inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
          state.active
            ? "bg-background text-primary shadow-sm shadow-primary/10 border border-primary/20"
            : "hover:text-foreground hover:bg-muted/80",
          className
        )
      }
      {...props}
    />
  )
}

interface TabsContentProps
  extends Omit<React.ComponentProps<typeof BaseTabs.Panel>, "value" | "className"> {
  value: string
  className?: string
}

function TabsContent({ className, value, ref, ...props }: TabsContentProps) {
  return (
    <BaseTabs.Panel
      ref={ref}
      value={value}
      className={cn(
        "mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        className
      )}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
