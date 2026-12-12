import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Plus, Search, Server } from "lucide-react";
import { cn } from "@/lib/cn";
import { getArrowKeyIndex } from "@/lib/ui-utils";

export interface DiscoveredService {
  name: string;
  eventCount?: number;
}

interface ServiceRootPickerProps {
  value: string;
  services: DiscoveredService[];
  isLoading?: boolean;
  onSelect: (service: string) => void;
}

function formatEventCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}m`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

export function ServiceRootPicker({
  value,
  services,
  isLoading = false,
  onSelect,
}: ServiceRootPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const trimmedQuery = query.trim();

  const filteredServices = useMemo(() => {
    if (!trimmedQuery) return services;
    const needle = trimmedQuery.toLowerCase();
    return services.filter((svc) => svc.name.toLowerCase().includes(needle));
  }, [services, trimmedQuery]);

  const hasExactMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    const needle = trimmedQuery.toLowerCase();
    return services.some((svc) => svc.name.toLowerCase() === needle);
  }, [services, trimmedQuery]);

  const showManualOption = trimmedQuery.length > 0 && !hasExactMatch;
  const totalOptions = filteredServices.length + (showManualOption ? 1 : 0);

  const clampedActiveIndex =
    totalOptions === 0 ? -1 : Math.min(Math.max(activeIndex, 0), totalOptions - 1);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const commitSelection = (serviceName: string) => {
    const cleaned = serviceName.trim();
    if (!cleaned) return;
    onSelect(cleaned);
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    triggerRef.current?.focus();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (totalOptions > 0) {
        setActiveIndex(getArrowKeyIndex(event.key, clampedActiveIndex, totalOptions));
      }
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (clampedActiveIndex >= 0 && clampedActiveIndex < filteredServices.length) {
        commitSelection(filteredServices[clampedActiveIndex].name);
      } else if (trimmedQuery) {
        commitSelection(trimmedQuery);
      }
    }
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-2">
      <span className="text-xs text-muted-foreground font-medium whitespace-nowrap">
        Root service
      </span>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label="Root service"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              setQuery("");
              setActiveIndex(0);
            }
            return next;
          });
        }}
        className={cn(
          "flex items-center justify-between gap-4 bg-card border border-border hover:border-primary/50 rounded-md px-3 py-1.5 text-xs text-foreground min-w-[176px] h-8 transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          open && "border-primary/60 ring-1 ring-primary/40",
        )}
      >
        <span className={cn("font-mono truncate", !value && "text-muted-foreground")}>
          {value || (isLoading ? "Discovering services…" : "Select root service...")}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground shrink-0 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && (
        <div
          className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-lg border border-border bg-popover text-popover-foreground shadow-xl shadow-black/40 overflow-hidden"
          style={{ marginLeft: "4.75rem" }}
        >
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-border bg-background/60">
            <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <input
              ref={inputRef}
              type="text"
              aria-label="Filter or enter root service"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="Filter or type service name..."
              className="w-full bg-transparent text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <div role="listbox" aria-label="Available services" className="max-h-60 overflow-y-auto p-1">
            {filteredServices.map((svc, idx) => {
              const isSelected = svc.name === value;
              const isHighlighted = idx === clampedActiveIndex;
              return (
                <button
                  key={svc.name}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => commitSelection(svc.name)}
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition-colors",
                    isHighlighted ? "bg-primary/15 text-foreground" : "text-foreground/90 hover:bg-primary/10",
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Server className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="font-mono truncate">{svc.name}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {typeof svc.eventCount === "number" && (
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {formatEventCount(svc.eventCount)}
                      </span>
                    )}
                    {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                  </span>
                </button>
              );
            })}

            {showManualOption && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                onMouseEnter={() => setActiveIndex(filteredServices.length)}
                onClick={() => commitSelection(trimmedQuery)}
                className={cn(
                  "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition-colors",
                  clampedActiveIndex === filteredServices.length
                    ? "bg-primary/20 text-foreground"
                    : "text-primary hover:bg-primary/10",
                )}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Load service <span className="font-mono font-semibold">"{trimmedQuery}"</span>
                </span>
              </button>
            )}

            {filteredServices.length === 0 && !showManualOption && (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                {isLoading
                  ? "Discovering services from Collector…"
                  : "No services discovered. Type a service name and press Enter."}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
