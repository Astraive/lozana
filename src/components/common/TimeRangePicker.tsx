import * as React from "react"
import { Clock, ChevronDown, Check, AlertCircle } from "lucide-react"
import { cn } from "@/lib/cn"
import { getArrowKeyIndex } from "@/lib/ui-utils"
import {
  DEFAULT_TIME_RANGE,
  RELATIVE_TIME_PRESETS,
  formatTimeRangeLabel,
  formatTimeRangeTitle,
  normalizeTimeRange,
  parseUtcInput,
  resolveRangeBounds,
  type RelativeTimePreset,
  type TimeRange,
} from "@/lib/time-range"

interface TimeRangePickerProps {
  value: TimeRange | string
  onChange: (range: TimeRange) => void
  className?: string
}

export function TimeRangePicker({ value, onChange, className }: TimeRangePickerProps) {
  const normalizedValue = React.useMemo(
    () => normalizeTimeRange(value, DEFAULT_TIME_RANGE),
    [value],
  )

  const [open, setOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(-1)
  const [fromInput, setFromInput] = React.useState("")
  const [toInput, setToInput] = React.useState("")
  const [validationError, setValidationError] = React.useState<string | null>(null)

  const ref = React.useRef<HTMLDivElement>(null)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const listboxId = React.useId()
  const fromInputId = React.useId()
  const toInputId = React.useId()

  const syncAbsoluteDraft = React.useCallback((range: TimeRange) => {
    const bounds = resolveRangeBounds(range)
    setFromInput(bounds.from)
    setToInput(bounds.to)
    setValidationError(null)
  }, [])

  const openPopover = React.useCallback(
    (initialActiveIndex?: number) => {
      syncAbsoluteDraft(normalizedValue)
      const selectedIndex =
        normalizedValue.type === "relative"
          ? RELATIVE_TIME_PRESETS.findIndex((r) => r.value === normalizedValue.preset)
          : -1
      setActiveIndex(initialActiveIndex ?? selectedIndex)
      setOpen(true)
    },
    [normalizedValue, syncAbsoluteDraft],
  )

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

  const selectedLabel = formatTimeRangeLabel(normalizedValue)
  const selectedTitle = formatTimeRangeTitle(normalizedValue)

  const selectRelative = (preset: RelativeTimePreset) => {
    onChange({ type: "relative", preset })
    setOpen(false)
    setActiveIndex(-1)
    setValidationError(null)
  }

  const validateAbsoluteDraft = (fromRaw: string, toRaw: string) => {
    const fromIso = parseUtcInput(fromRaw)
    const toIso = parseUtcInput(toRaw)
    if (!fromIso || !toIso) {
      return {
        ok: false as const,
        error: "Use valid UTC timestamps (YYYY-MM-DD HH:mm:ss UTC or ISO-8601).",
      }
    }
    if (Date.parse(fromIso) >= Date.parse(toIso)) {
      return {
        ok: false as const,
        error: "Start time must be before end time.",
      }
    }
    return { ok: true as const, fromIso, toIso }
  }

  const handleApplyAbsolute = (e?: React.FormEvent) => {
    e?.preventDefault()
    const result = validateAbsoluteDraft(fromInput, toInput)
    if (!result.ok) {
      setValidationError(result.error)
      return
    }
    setValidationError(null)
    onChange({ type: "absolute", from: result.fromIso, to: result.toIso })
    setOpen(false)
    setActiveIndex(-1)
  }

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      if (!open) {
        const selectedIndex =
          normalizedValue.type === "relative"
            ? RELATIVE_TIME_PRESETS.findIndex((r) => r.value === normalizedValue.preset)
            : -1
        const nextIndex =
          e.key === "ArrowDown"
            ? Math.max(selectedIndex, 0)
            : selectedIndex >= 0
            ? selectedIndex
            : RELATIVE_TIME_PRESETS.length - 1
        openPopover(nextIndex)
      } else {
        setActiveIndex((index) =>
          getArrowKeyIndex(e.key, index, RELATIVE_TIME_PRESETS.length),
        )
      }
    } else if ((e.key === "Enter" || e.key === " ") && open && activeIndex >= 0) {
      e.preventDefault()
      selectRelative(RELATIVE_TIME_PRESETS[activeIndex].value)
    }
  }

  const isAbsoluteActive = normalizedValue.type === "absolute"

  return (
    <div ref={ref} className={cn("relative inline-block", className)}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label="Time range"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && activeIndex >= 0
            ? `${listboxId}-option-${RELATIVE_TIME_PRESETS[activeIndex].value}`
            : undefined
        }
        title={selectedTitle}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs font-medium font-mono transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          open || isAbsoluteActive
            ? "bg-card border-primary/50 text-foreground shadow-sm shadow-primary/10"
            : "bg-card/60 border-border text-muted-foreground hover:bg-primary/10 hover:text-foreground hover:border-primary/40",
        )}
        onClick={() => {
          if (!open) {
            openPopover()
          } else {
            setOpen(false)
          }
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <Clock className={cn("h-3.5 w-3.5 shrink-0", (open || isAbsoluteActive) && "text-primary")} />
        <span className="truncate max-w-[220px]">{selectedLabel}</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {open && (
        <div
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[min(490px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl shadow-black/40 animate-in fade-in-0 zoom-in-95 flex flex-col sm:flex-row"
          data-testid="time-range-popover"
        >
          {/* Left Pane: Absolute Time Range */}
          <form
            onSubmit={handleApplyAbsolute}
            className="flex-1 sm:w-[290px] p-4 border-b sm:border-b-0 sm:border-r border-border flex flex-col justify-between bg-popover"
          >
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-foreground tracking-tight">
                Absolute time range
              </h3>

              <div className="space-y-1">
                <label
                  htmlFor={fromInputId}
                  className="block text-[11px] font-medium text-muted-foreground"
                >
                  From
                </label>
                <input
                  id={fromInputId}
                  type="text"
                  value={fromInput}
                  onChange={(e) => {
                    setFromInput(e.target.value)
                    if (validationError) setValidationError(null)
                  }}
                  placeholder="YYYY-MM-DD HH:mm:ss UTC"
                  spellCheck={false}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[11.5px] font-mono text-foreground placeholder:text-muted-foreground/60 focus:border-primary/60 focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={toInputId}
                  className="block text-[11px] font-medium text-muted-foreground"
                >
                  To
                </label>
                <input
                  id={toInputId}
                  type="text"
                  value={toInput}
                  onChange={(e) => {
                    setToInput(e.target.value)
                    if (validationError) setValidationError(null)
                  }}
                  placeholder="YYYY-MM-DD HH:mm:ss UTC"
                  spellCheck={false}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[11.5px] font-mono text-foreground placeholder:text-muted-foreground/60 focus:border-primary/60 focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </div>

              {validationError ? (
                <p
                  role="alert"
                  className="flex items-start gap-1.5 text-[11px] text-destructive leading-snug"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{validationError}</span>
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground leading-snug pt-0.5">
                  Auto-refresh pauses on custom ranges
                </p>
              )}
            </div>

            <button
              type="submit"
              className="mt-4 w-full rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Apply time range
            </button>
          </form>

          {/* Right Pane: Quick Relative Ranges */}
          <div className="sm:w-[200px] p-3 bg-muted/30 flex flex-col">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-2 pb-2">
              Quick ranges
            </h3>
            <div
              id={listboxId}
              role="listbox"
              aria-label="Time range"
              className="space-y-0.5"
            >
              {RELATIVE_TIME_PRESETS.map((range, index) => {
                const isSelected =
                  normalizedValue.type === "relative" &&
                  normalizedValue.preset === range.value
                const isActive = index === activeIndex
                return (
                  <button
                    key={range.value}
                    type="button"
                    id={`${listboxId}-option-${range.value}`}
                    role="option"
                    aria-selected={isSelected}
                    className={cn(
                      "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[11.5px] font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      isSelected
                        ? "bg-primary/15 text-primary border border-primary/25 font-medium"
                        : isActive
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground/80 hover:bg-accent/70 hover:text-foreground border border-transparent",
                    )}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectRelative(range.value)}
                  >
                    <span>{range.label}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
