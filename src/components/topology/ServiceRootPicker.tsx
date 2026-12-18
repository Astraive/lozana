import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown, Plus, Server } from "lucide-react";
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
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);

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

  const getOptionId = (index: number): string | undefined => {
    if (index < 0 || index >= totalOptions) return undefined;
    if (index < filteredServices.length) {
      return `${baseId}-option-${index}`;
    }
    return `${baseId}-option-manual`;
  };

  const activeOptionId = open ? getOptionId(clampedActiveIndex) : undefined;

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
        setActiveIndex(0);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  useEffect(() => {
    if (!open || clampedActiveIndex < 0) return;
    optionRefs.current[clampedActiveIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [open, clampedActiveIndex]);

  const openListbox = (preferredIndex?: number) => {
    setQuery("");
    if (typeof preferredIndex === "number") {
      setActiveIndex(preferredIndex);
    } else {
      const selectedIdx = services.findIndex((svc) => svc.name === value);
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
    }
    setOpen(true);
  };

  const closeListbox = (selectIfFocused = false) => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    if (selectIfFocused) {
      requestAnimationFrame(() => {
        if (document.activeElement === inputRef.current) {
          inputRef.current?.select();
        }
      });
    }
  };

  const commitSelection = (serviceName: string) => {
    const cleaned = serviceName.trim();
    if (!cleaned) return;
    onSelect(cleaned);
    inputRef.current?.focus();
    closeListbox(true);
  };

  const handleContainerBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget as Node | null;
    if (nextFocused && containerRef.current?.contains(nextFocused)) {
      return;
    }
    closeListbox();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        closeListbox(true);
      }
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        const selectedIdx = services.findIndex((svc) => svc.name === value);
        const fallbackIdx =
          event.key === "ArrowUp" ? Math.max(services.length - 1, 0) : 0;
        openListbox(selectedIdx >= 0 ? selectedIdx : fallbackIdx);
        return;
      }
      if (totalOptions > 0) {
        setActiveIndex(getArrowKeyIndex(event.key, clampedActiveIndex, totalOptions));
      }
      return;
    }

    if (event.key === "Enter") {
      if (!open) return;
      event.preventDefault();
      if (clampedActiveIndex >= 0 && clampedActiveIndex < filteredServices.length) {
        commitSelection(filteredServices[clampedActiveIndex].name);
      } else if (trimmedQuery) {
        commitSelection(trimmedQuery);
      }
    }
  };

  const displayValue = open ? query : value;
  const placeholderText = open
    ? value || (isLoading ? "Discovering services…" : "Filter or type service name...")
    : isLoading
      ? "Discovering services…"
      : "Select root service...";

  return (
    <div
      ref={containerRef}
      onBlur={handleContainerBlur}
      className="relative inline-flex items-center gap-2"
    >
      <label
        htmlFor={inputId}
        className="text-xs text-muted-foreground font-medium whitespace-nowrap"
      >
        Root service
      </label>

      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          spellCheck={false}
          value={displayValue}
          placeholder={placeholderText}
          onFocus={(event) => {
            if (!open) {
              event.currentTarget.select();
            }
          }}
          onClick={() => {
            if (!open) {
              openListbox();
            }
          }}
          onChange={(event) => {
            if (!open) {
              setOpen(true);
            }
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
          className={cn(
            "bg-card border border-border hover:border-primary/50 rounded-md pl-3 pr-8 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground min-w-[196px] h-8 transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            open && "border-primary/60 ring-1 ring-primary/40",
          )}
        />

        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle root service options"
          aria-expanded={open}
          aria-controls={listboxId}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (open) {
              closeListbox();
            } else {
              openListbox();
            }
            inputRef.current?.focus();
          }}
          className="absolute right-1.5 inline-flex items-center justify-center h-6 w-6 rounded text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        </button>

        <div
          hidden={!open}
          className={cn(
            "absolute left-0 top-full mt-1.5 z-50 w-72 rounded-lg border border-border bg-popover text-popover-foreground shadow-xl shadow-black/40 overflow-hidden",
            !open && "hidden",
          )}
        >
          <div
            id={listboxId}
            role="listbox"
            aria-label="Available services"
            className={cn(
              "max-h-60 overflow-y-auto p-1",
              filteredServices.length === 0 && !showManualOption && "hidden",
            )}
          >
            {filteredServices.map((svc, idx) => {
              const isSelected = svc.name === value;
              const isHighlighted = idx === clampedActiveIndex;
              const optionId = `${baseId}-option-${idx}`;
              return (
                <div
                  key={svc.name}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  id={optionId}
                  role="option"
                  aria-selected={isSelected}
                  data-active={isHighlighted ? "true" : "false"}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => commitSelection(svc.name)}
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs text-left cursor-pointer transition-colors",
                    isHighlighted
                      ? "bg-primary/15 text-foreground"
                      : "text-foreground/90 hover:bg-primary/10",
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Server aria-hidden="true" className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="font-mono truncate">{svc.name}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {typeof svc.eventCount === "number" && (
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {formatEventCount(svc.eventCount)}
                      </span>
                    )}
                    {isSelected && <Check aria-hidden="true" className="h-3.5 w-3.5 text-primary" />}
                  </span>
                </div>
              );
            })}

            {showManualOption && (
              <div
                ref={(el) => {
                  optionRefs.current[filteredServices.length] = el;
                }}
                id={`${baseId}-option-manual`}
                role="option"
                aria-selected={false}
                data-active={clampedActiveIndex === filteredServices.length ? "true" : "false"}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(filteredServices.length)}
                onClick={() => commitSelection(trimmedQuery)}
                className={cn(
                  "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left cursor-pointer transition-colors",
                  clampedActiveIndex === filteredServices.length
                    ? "bg-primary/20 text-foreground"
                    : "text-primary hover:bg-primary/10",
                )}
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Load service <span className="font-mono font-semibold">"{trimmedQuery}"</span>
                </span>
              </div>
            )}
          </div>

          {open && filteredServices.length === 0 && !showManualOption && (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-4 text-center text-xs text-muted-foreground"
            >
              {isLoading
                ? "Discovering services from Collector…"
                : "No services discovered. Type a service name and press Enter."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
