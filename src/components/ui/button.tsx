import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/cn"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-sm shadow-primary/20 hover:bg-primary/90 hover:shadow-primary/30",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm shadow-destructive/20 hover:bg-destructive/90 hover:shadow-destructive/30",
        outline:
          "border border-border bg-transparent shadow-sm hover:bg-accent/15 hover:text-foreground hover:border-accent/50",
        secondary:
          "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost:
          "hover:bg-primary/10 hover:text-primary",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size, className }))
    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<{
        className?: string
        ref?: React.Ref<HTMLElement>
        [key: string]: unknown
      }>
      const childRef = child.props.ref
      const mergedProps = { ...props }
      for (const propName of Object.keys(props)) {
        const buttonHandler = props[propName as keyof typeof props]
        const childHandler = child.props[propName]
        if (
          /^on[A-Z]/.test(propName) &&
          typeof buttonHandler === "function" &&
          typeof childHandler === "function"
        ) {
          mergedProps[propName as keyof typeof mergedProps] = ((...args: unknown[]) => {
            childHandler(...args)
            buttonHandler(...args)
          }) as never
        }
      }
      const mergedRef = (node: HTMLElement | null) => {
        if (typeof ref === "function") ref(node as HTMLButtonElement | null)
        else if (ref) ref.current = node as HTMLButtonElement | null
        if (typeof childRef === "function") childRef(node)
        else if (childRef) childRef.current = node
      }
      return React.cloneElement(child, {
        ...mergedProps,
        className: cn(classes, child.props.className),
        ref: mergedRef,
      })
    }

    return (
      <button
        className={classes}
        ref={ref}
        {...props}
      >
        {children}
      </button>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
