import * as React from "react"

import { cn } from "@/lib/cn"

function Card({ className, ref, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      ref={ref}
      className={cn(
        "rounded-lg border border-border bg-card text-card-foreground shadow-sm transition-colors",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ref, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      ref={ref}
      className={cn("flex flex-col space-y-1.5 p-5", className)}
      {...props}
    />
  )
}

type CardTitleHeading = "h2" | "h3" | "h4" | "h5" | "h6"

export interface CardTitleProps extends React.ComponentProps<"h3"> {
  as?: CardTitleHeading
}

function CardTitle({
  as: Component = "h3",
  className,
  ref,
  ...props
}: CardTitleProps) {
  return (
    <Component
      ref={ref}
      className={cn(
        "text-sm font-semibold leading-none uppercase tracking-wider",
        className
      )}
      {...props}
    />
  )
}

function CardDescription({
  className,
  ref,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      ref={ref}
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardContent({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) {
  return <div ref={ref} className={cn("p-5 pt-0", className)} {...props} />
}

function CardFooter({ className, ref, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      ref={ref}
      className={cn("flex items-center p-5 pt-0", className)}
      {...props}
    />
  )
}

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent }
