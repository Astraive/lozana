import * as React from "react"
import { Clock, ChevronDown } from "lucide-react"
import { cn } from "@/lib/cn"
import { getArrowKeyIndex } from "@/lib/ui-utils"
import { TIME_RANGE_PRESETS } from "@/lib/time-range"

interface TimeRangePickerProps {
  value: string
  onChange: (range: string) => void
  className?: string
}

export function TimeRangePicker({ value, onChange, className }: TimeRangePickerProps) {
  const [open, setOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(-1)
  const ref = React.useRef<HTMLDivElement>(null)
  const listboxId = React.useId()

  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", handleClickOutside)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [])

  const selectedLabel =
    TIME_RANGE_PRESETS.find((r) => r.value === value)?.label ?? `Last ${value}`

  const select = (rangeValue: string) => {
    onChange(rangeValue)
    setOpen(false)
    setActiveIndex(-1)
  }

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      if (!open) {
        const selectedIndex = TIME_RANGE_PRESETS.findIndex((r) => r.value === value)
        setActiveIndex(
          e.key === "ArrowDown"
            ? Math.max(selectedIndex, 0)
            : selectedIndex >= 0
            ? selectedIndex
            : TIME_RANGE_PRESETS.length - 1
        )
        setOpen(true)
      } else {
        setActiveIndex((index) => getArrowKeyIndex(e.key, index, TIME_RANGE_PRESETS.length))
      }
    } else if ((e.key === "Enter" || e.key === " ") && open && activeIndex >= 0) {
      e.preventDefault()
      select(TIME_RANGE_PRESETS[activeIndex].value)
    }
  }

  return (
    <div ref={ref} className={cn("relative inline-block", className)}>
      <button
        type="button"
        role="combobox"
        aria-label="Time range"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && activeIndex >= 0
            ? `${listboxId}-option-${TIME_RANGE_PRESETS[activeIndex].value}`
            : undefined
        }
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs text-muted-foreground hover:bg-primary/10 hover:text-foreground hover:border-primary/40 transition-colors font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        onClick={() => {
          if (!open) {
            const selectedIndex = TIME_RANGE_PRESETS.findIndex((r) => r.value === value)
            setActiveIndex(selectedIndex)
          }
          setOpen(!open)
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <Clock className="h-3.5 w-3.5 shrink-0" />
        <span>{selectedLabel}</span>
        <ChevronDown className={cn("h-3 w-3 shrink-0 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div id={listboxId} role="listbox" aria-label="Time range" className="absolute right-0 z-50 mt-1 w-36 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md shadow-primary/5 animate-in fade-in-0 zoom-in-95">
          {TIME_RANGE_PRESETS.map((range, index) => (
            <button
              key={range.value}
              type="button"
              id={`${listboxId}-option-${range.value}`}
              role="option"
              aria-selected={value === range.value}
              className={cn(
                "flex w-full items-center rounded-sm px-2 py-1.5 text-xs transition-colors hover:bg-primary/10 hover:text-primary focus-visible:bg-primary/10 focus-visible:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset font-mono",
                (value === range.value || index === activeIndex) && "bg-primary/10 text-primary font-medium"
              )}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => select(range.value)}
            >
              {range.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
