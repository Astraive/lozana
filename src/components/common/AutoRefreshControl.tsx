import * as React from "react"
import { RefreshCw, ChevronDown, Check, Pause } from "lucide-react"
import { cn } from "@/lib/cn"
import { getArrowKeyIndex } from "@/lib/ui-utils"
import { useAppStore } from "@/stores/app.store"
import {
  AUTO_REFRESH_OPTIONS,
  formatAutoRefreshLabel,
  type TimeRange,
} from "@/lib/time-range"

interface AutoRefreshControlProps {
  onRefresh: () => void
  isRefreshing?: boolean
  interval?: number
  onIntervalChange?: (seconds: number) => void
  timeRange?: TimeRange
  className?: string
}

export function AutoRefreshControl({
  onRefresh,
  isRefreshing = false,
  interval: controlledInterval,
  onIntervalChange,
  timeRange: controlledTimeRange,
  className,
}: AutoRefreshControlProps) {
  const storeInterval = useAppStore((s) => s.autoRefreshInterval)
  const storeSetInterval = useAppStore((s) => s.setAutoRefreshInterval)
  const storeTimeRange = useAppStore((s) => s.timeRange)

  const interval = controlledInterval ?? storeInterval
  const setIntervalValue = onIntervalChange ?? storeSetInterval
  const timeRange = controlledTimeRange ?? storeTimeRange

  const [open, setOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(-1)
  const ref = React.useRef<HTMLDivElement>(null)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const listboxId = React.useId()

  const isPausedByAbsoluteRange = timeRange.type === "absolute" && interval > 0
  const isLive = timeRange.type === "relative" && interval > 0
  const intervalLabel = formatAutoRefreshLabel(interval)

  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [])

  const selectInterval = (seconds: number) => {
    setIntervalValue(seconds)
    setOpen(false)
    setActiveIndex(-1)
  }

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      if (!open) {
        const selectedIndex = AUTO_REFRESH_OPTIONS.findIndex((o) => o.value === interval)
        setActiveIndex(
          e.key === "ArrowDown"
            ? Math.max(selectedIndex, 0)
            : selectedIndex >= 0
            ? selectedIndex
            : AUTO_REFRESH_OPTIONS.length - 1,
        )
        setOpen(true)
      } else {
        setActiveIndex((index) =>
          getArrowKeyIndex(e.key, index, AUTO_REFRESH_OPTIONS.length),
        )
      }
    } else if ((e.key === "Enter" || e.key === " ") && open && activeIndex >= 0) {
      e.preventDefault()
      selectInterval(AUTO_REFRESH_OPTIONS[activeIndex].value)
    }
  }

  return (
    <div ref={ref} className={cn("relative inline-flex", className)}>
      <div
        className={cn(
          "inline-flex h-8 items-center rounded-md overflow-hidden border transition-colors bg-card/60",
          isPausedByAbsoluteRange
            ? "border-amber-500/40"
            : isLive
            ? "border-primary/40"
            : "border-border",
        )}
      >
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh now"
          title="Refresh now"
          className="inline-flex h-full items-center justify-center px-2 text-muted-foreground hover:text-foreground hover:bg-accent/60 border-r border-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin text-primary")} />
        </button>

        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={
            isPausedByAbsoluteRange
              ? `Auto-refresh paused (${intervalLabel})`
              : `Auto-refresh interval: ${intervalLabel}`
          }
          title={
            isPausedByAbsoluteRange
              ? `Auto-refresh (${intervalLabel}) paused while an absolute time range is active`
              : `Auto-refresh: ${intervalLabel}`
          }
          onClick={() => {
            if (!open) {
              const selectedIndex = AUTO_REFRESH_OPTIONS.findIndex((o) => o.value === interval)
              setActiveIndex(selectedIndex)
            }
            setOpen((prev) => !prev)
          }}
          onKeyDown={handleTriggerKeyDown}
          className={cn(
            "inline-flex h-full items-center gap-1 px-2 text-[11.5px] font-mono font-medium hover:bg-accent/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            isPausedByAbsoluteRange
              ? "text-amber-400"
              : isLive
              ? "text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {isPausedByAbsoluteRange ? (
            <>
              <Pause className="h-3 w-3 shrink-0" />
              <span>Paused</span>
            </>
          ) : (
            <span>{intervalLabel}</span>
          )}
          <ChevronDown
            className={cn(
              "h-3 w-3 shrink-0 transition-transform duration-150",
              isPausedByAbsoluteRange
                ? "text-amber-400/80"
                : isLive
                ? "text-primary/80"
                : "text-muted-foreground",
              open && "rotate-180",
            )}
          />
        </button>
      </div>

      {open && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-44 overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl shadow-black/40 animate-in fade-in-0 zoom-in-95">
          {isPausedByAbsoluteRange && (
            <div className="px-2 py-1.5 mb-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-[10.5px] text-amber-400 leading-tight">
              Paused on absolute range
            </div>
          )}
          <div id={listboxId} role="listbox" aria-label="Auto-refresh interval" className="space-y-0.5">
            {AUTO_REFRESH_OPTIONS.map((opt, index) => {
              const isSelected = interval === opt.value
              const isActive = index === activeIndex
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => selectInterval(opt.value)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-xs font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    isSelected
                      ? "bg-primary/15 text-primary font-medium"
                      : isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground/80 hover:bg-accent/70 hover:text-foreground",
                  )}
                >
                  <span>{opt.label}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
