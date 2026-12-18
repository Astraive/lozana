import { isValidElement, useEffect, type ReactElement } from "react"
import { useTheme } from "@/components/layout/theme-provider"
import { Toaster as Sonner, toast, type ToasterProps, type ToastT } from "sonner"

function replayActiveToast(item: ToastT) {
  const options = { id: item.id, toasterId: item.toasterId }
  if (isValidElement(item.jsx)) {
    const jsxNode = item.jsx as ReactElement
    toast.custom(() => jsxNode, options)
    return
  }
  switch (item.type) {
    case "success":
      toast.success(item.title, options)
      break
    case "info":
      toast.info(item.title, options)
      break
    case "warning":
      toast.warning(item.title, options)
      break
    case "error":
      toast.error(item.title, options)
      break
    case "loading":
      toast.loading(item.title, options)
      break
    default:
      toast(item.title, options)
      break
  }
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme()

  // Sonner's <Toaster /> subscribes to ToastState in its own useEffect and
  // starts with an empty local toast list, so toasts emitted before mount
  // remain in ToastState.getActiveToasts() without being rendered. Replay them
  // after the child <Sonner /> effect has subscribed.
  useEffect(() => {
    if (typeof toast.getToasts !== "function") return
    for (const item of toast.getToasts()) {
      if ("dismiss" in item && item.dismiss) continue
      const active = item as ToastT
      if ((props.id ?? undefined) !== (active.toasterId ?? undefined)) continue
      replayActiveToast(active)
    }
  }, [props.id])

  return (
    <Sonner
      theme={resolvedTheme as ToasterProps["theme"]}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-card group-[.toaster]:text-card-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg group-[.toaster]:shadow-primary/5 font-mono",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
