import * as React from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { QueryClientContext, useIsFetching } from "@tanstack/react-query";
import { ChevronDown, RefreshCw, RotateCw } from "lucide-react";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { queryClient as defaultQueryClient } from "@/lib/query-client";
import { useAppStore } from "@/stores/app.store";
import {
  AUTO_REFRESH_OPTIONS,
  parseTimeRangeFromSearchParams,
  timeRangeEquals,
  writeTimeRangeToSearchParams,
  type TimeRange,
} from "@/lib/time-range";
import { cn } from "@/lib/cn";
import { getArrowKeyIndex } from "@/lib/ui-utils";

function AutoRefreshPicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (seconds: number) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const ref = React.useRef<HTMLDivElement>(null);
  const listboxId = React.useId();

  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const selectedLabel =
    AUTO_REFRESH_OPTIONS.find((opt) => opt.value === value)?.label ??
    (value > 0 ? `${value}s` : "Off");

  const select = (seconds: number) => {
    onChange(seconds);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        const selectedIndex = AUTO_REFRESH_OPTIONS.findIndex((opt) => opt.value === value);
        setActiveIndex(
          e.key === "ArrowDown"
            ? Math.max(selectedIndex, 0)
            : selectedIndex >= 0
            ? selectedIndex
            : AUTO_REFRESH_OPTIONS.length - 1,
        );
        setOpen(true);
      } else {
        setActiveIndex((index) => getArrowKeyIndex(e.key, index, AUTO_REFRESH_OPTIONS.length));
      }
    } else if ((e.key === "Enter" || e.key === " ") && open && activeIndex >= 0) {
      e.preventDefault();
      select(AUTO_REFRESH_OPTIONS[activeIndex].value);
    }
  };

  const isActive = value > 0;

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        role="combobox"
        aria-label="Auto-refresh interval"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && activeIndex >= 0
            ? `${listboxId}-option-${AUTO_REFRESH_OPTIONS[activeIndex].value}`
            : undefined
        }
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          isActive
            ? "border-primary/50 text-foreground hover:border-primary"
            : "border-input text-muted-foreground hover:border-primary/40 hover:bg-primary/10 hover:text-foreground",
        )}
        onClick={() => {
          if (!open) {
            const selectedIndex = AUTO_REFRESH_OPTIONS.findIndex((opt) => opt.value === value);
            setActiveIndex(selectedIndex);
          }
          setOpen(!open);
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <RotateCw className={cn("h-3.5 w-3.5 shrink-0", isActive ? "text-primary" : "text-muted-foreground")} />
        <span>{selectedLabel}</span>
        <ChevronDown className={cn("h-3 w-3 shrink-0 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Auto-refresh interval"
          className="absolute right-0 z-50 mt-1 w-28 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md shadow-primary/5 animate-in fade-in-0 zoom-in-95"
        >
          {AUTO_REFRESH_OPTIONS.map((option, index) => (
            <button
              key={option.value}
              type="button"
              id={`${listboxId}-option-${option.value}`}
              role="option"
              aria-selected={value === option.value}
              className={cn(
                "flex w-full items-center rounded-sm px-2 py-1.5 text-xs transition-colors hover:bg-primary/10 hover:text-primary focus-visible:bg-primary/10 focus-visible:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset font-mono",
                (value === option.value || index === activeIndex) && "bg-primary/10 text-primary font-medium",
              )}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => select(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AnalyticalControlBar() {
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = React.useContext(QueryClientContext) ?? defaultQueryClient;

  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const autoRefreshInterval = useAppStore((s) => s.autoRefreshInterval);
  const setAutoRefreshInterval = useAppStore((s) => s.setAutoRefreshInterval);
  const scopeRevision = useAppStore((s) => s.queryScopeRevision);

  const [isManualRefreshing, setIsManualRefreshing] = React.useState(false);
  const spinTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeFetching = useIsFetching(
    {
      queryKey: ["scope", scopeRevision, "events"],
    },
    queryClient,
  );

  // Sync `?range=<preset>` or `?from=...&to=...` from URL into store when present (bookmarkable links).
  const lastSyncedUrlKeyRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const urlRange = parseTimeRangeFromSearchParams(searchParams);
    if (!urlRange) {
      lastSyncedUrlKeyRef.current = null;
      return;
    }
    const urlKey =
      urlRange.type === "relative"
        ? `rel:${urlRange.preset}`
        : `abs:${urlRange.from}:${urlRange.to}`;
    if (urlKey === lastSyncedUrlKeyRef.current) return;
    lastSyncedUrlKeyRef.current = urlKey;
    const current = useAppStore.getState().timeRange;
    if (!timeRangeEquals(current, urlRange)) {
      setTimeRange(urlRange);
    }
  }, [searchParams, setTimeRange]);

  React.useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  const handleTimeRangeChange = React.useCallback(
    (nextRange: TimeRange) => {
      lastSyncedUrlKeyRef.current =
        nextRange.type === "relative"
          ? `rel:${nextRange.preset}`
          : `abs:${nextRange.from}:${nextRange.to}`;
      setTimeRange(nextRange);
      setSearchParams(
        (prev) => writeTimeRangeToSearchParams(prev, nextRange),
        { replace: true },
      );
    },
    [setTimeRange, setSearchParams],
  );

  const handleManualRefresh = React.useCallback(async () => {
    setIsManualRefreshing(true);
    if (spinTimerRef.current !== null) {
      clearTimeout(spinTimerRef.current);
    }

    const normalizedPath = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");
    const invalidations: Promise<void>[] = [
      queryClient.invalidateQueries({
        queryKey: ["scope", scopeRevision, "events"],
        refetchType: "active",
      }),
    ];

    if (normalizedPath === "/traces") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: ["scope", scopeRevision, "traces"],
          refetchType: "active",
        }),
      );
    } else if (normalizedPath === "/") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: ["scope", scopeRevision, "collector", "health"],
          refetchType: "active",
        }),
      );
    }

    try {
      await Promise.all(invalidations);
    } finally {
      spinTimerRef.current = setTimeout(() => {
        setIsManualRefreshing(false);
        spinTimerRef.current = null;
      }, 350);
    }
  }, [pathname, queryClient, scopeRevision]);

  const spinning = isManualRefreshing || activeFetching > 0;

  return (
    <div
      data-testid="analytical-control-bar"
      className="flex h-11 shrink-0 items-center justify-end border-b border-border bg-background px-4 lg:px-6"
    >
      <div className="flex items-center gap-2">
        <TimeRangePicker value={timeRange} onChange={handleTimeRangeChange} />
        <AutoRefreshPicker value={autoRefreshInterval} onChange={setAutoRefreshInterval} />
        <button
          type="button"
          aria-label="Refresh telemetry"
          title="Refresh now"
          onClick={handleManualRefresh}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", spinning && "animate-spin text-primary")} />
        </button>
      </div>
    </div>
  );
}
