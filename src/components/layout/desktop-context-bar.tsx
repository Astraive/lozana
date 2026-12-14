import { useState, useRef, useEffect, useCallback, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useAppStore, type Environment } from "@/stores/app.store";
import { useCommandMenu } from "@/components/layout/command-menu-context";
import { getRouteTitle } from "@/components/layout/nav-items";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Check,
  ChevronDown,
  Clock,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Server,
  X,
} from "lucide-react";

const ENVIRONMENTS: readonly { value: Environment; label: string }[] = [
  { value: "all", label: "All" },
  { value: "production", label: "Production" },
  { value: "staging", label: "Staging" },
  { value: "dev", label: "Dev" },
];

function formatEnvironmentLabel(env: Environment): string {
  return ENVIRONMENTS.find((item) => item.value === env)?.label ?? env;
}

export function DesktopContextBar() {
  const { pathname } = useLocation();
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const activeEnvironment = useAppStore((s) => s.activeEnvironment);
  const setActiveEnvironment = useAppStore((s) => s.setActiveEnvironment);
  const activeCollector = useAppStore((s) => s.activeCollector);
  const setActiveCollector = useAppStore((s) => s.setActiveCollector);
  const recentCollectors = useAppStore((s) => s.recentCollectors);
  const { openMenu } = useCommandMenu();

  const [collectorOpen, setCollectorOpen] = useState(false);
  const [collectorDraft, setCollectorDraft] = useState(activeCollector);
  const collectorContainerRef = useRef<HTMLDivElement>(null);
  const collectorTriggerRef = useRef<HTMLButtonElement>(null);
  const collectorInputRef = useRef<HTMLInputElement>(null);

  const openCollectorPopover = useCallback(() => {
    setCollectorDraft(activeCollector);
    setCollectorOpen(true);
  }, [activeCollector]);

  const closeCollectorPopover = useCallback((restoreFocus = false) => {
    setCollectorOpen(false);
    if (restoreFocus) {
      collectorTriggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!collectorOpen) return;
    const frame = requestAnimationFrame(() => {
      collectorInputRef.current?.focus();
      collectorInputRef.current?.select();
    });

    const handleMouseDown = (e: MouseEvent) => {
      if (
        collectorContainerRef.current &&
        !collectorContainerRef.current.contains(e.target as Node)
      ) {
        closeCollectorPopover(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCollectorPopover(true);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [collectorOpen, closeCollectorPopover]);

  const handleCollectorSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveCollector(collectorDraft.trim());
    closeCollectorPopover(true);
  };

  const handleClearCollector = () => {
    setCollectorDraft("");
    setActiveCollector("");
    closeCollectorPopover(true);
  };

  const handleSelectRecentCollector = (id: string) => {
    setCollectorDraft(id);
    setActiveCollector(id);
    closeCollectorPopover(true);
  };

  const isEnvScoped = activeEnvironment !== "all";
  const isCollectorScoped = Boolean(activeCollector);
  const routeTitle = getRouteTitle(pathname);

  return (
    <header
      data-testid="desktop-context-bar"
      className="hidden h-11 shrink-0 items-center justify-between border-b border-border bg-sidebar px-4 lg:flex"
    >
      {/* Left: Sidebar collapse toggle + active route title */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? "Expand sidebar (⌘B)" : "Collapse sidebar (⌘B)"}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
        <span
          data-testid="desktop-context-title"
          className="truncate text-sm font-semibold tracking-tight text-foreground"
        >
          {routeTitle}
        </span>
      </div>

      {/* Right: Environment selector, Collector tenancy popover, Cmd+K trigger */}
      <div className="flex items-center gap-2">
        {/* Environment selector */}
        <DropdownMenu>
          <DropdownMenuTrigger
            data-testid="environment-selector-trigger"
            data-scoped={isEnvScoped ? "true" : "false"}
            aria-label={`Environment: ${activeEnvironment}`}
            title={`Active environment: ${formatEnvironmentLabel(activeEnvironment)}`}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
              isEnvScoped
                ? "border-primary/45 bg-primary/15 text-accent hover:border-primary/70 hover:bg-primary/20"
                : "border-border bg-background/60 text-muted-foreground hover:border-border/80 hover:text-foreground"
            )}
          >
            <Layers
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                isEnvScoped ? "text-accent" : "text-muted-foreground"
              )}
            />
            <span>{formatEnvironmentLabel(activeEnvironment)}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel>Environment</DropdownMenuLabel>
            {ENVIRONMENTS.map((env) => {
              const selected = activeEnvironment === env.value;
              return (
                <DropdownMenuItem
                  key={env.value}
                  aria-checked={selected}
                  onClick={() => setActiveEnvironment(env.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setActiveEnvironment(env.value);
                    }
                  }}
                  className={cn(
                    "justify-between text-xs",
                    selected && "bg-primary/10 font-medium text-accent"
                  )}
                >
                  <span>{env.label}</span>
                  {selected && <Check className="h-3.5 w-3.5 text-primary" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Collector tenancy selector */}
        <div ref={collectorContainerRef} className="relative">
          <button
            ref={collectorTriggerRef}
            type="button"
            data-testid="collector-selector-trigger"
            data-scoped={isCollectorScoped ? "true" : "false"}
            aria-label={`Collector: ${activeCollector || "default"}`}
            aria-haspopup="dialog"
            aria-expanded={collectorOpen}
            title={`Active collector: ${activeCollector || "default"}`}
            onClick={() =>
              collectorOpen ? closeCollectorPopover(false) : openCollectorPopover()
            }
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar",
              isCollectorScoped
                ? "border-primary/45 bg-primary/15 text-accent hover:border-primary/70 hover:bg-primary/20"
                : "border-border bg-background/60 text-muted-foreground hover:border-border/80 hover:text-foreground"
            )}
          >
            <Server
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                isCollectorScoped ? "text-accent" : "text-muted-foreground"
              )}
            />
            <span className="max-w-[160px] truncate font-mono text-[11px]">
              {activeCollector || "default"}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
          </button>

          {collectorOpen && (
            <div
              role="dialog"
              aria-label="Collector tenancy"
              className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-lg shadow-black/40"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Collector Tenancy
                </span>
                {activeCollector && (
                  <button
                    type="button"
                    onClick={handleClearCollector}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>

              <form onSubmit={handleCollectorSubmit} className="space-y-2">
                <Input
                  ref={collectorInputRef}
                  value={collectorDraft}
                  onChange={(e) => setCollectorDraft(e.target.value)}
                  placeholder="default (unscoped root)"
                  aria-label="Collector ID"
                  className="h-8 font-mono text-xs"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleClearCollector}
                    disabled={!activeCollector && !collectorDraft}
                    className="h-7 px-2 text-xs text-muted-foreground"
                  >
                    Use default
                  </Button>
                  <Button type="submit" size="sm" className="h-7 px-2.5 text-xs">
                    Apply
                  </Button>
                </div>
              </form>

              {recentCollectors.length > 0 && (
                <div className="mt-3 border-t border-border pt-2.5">
                  <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    <span>Recent collectors</span>
                  </div>
                  <div className="space-y-0.5">
                    {recentCollectors.map((id) => {
                      const selected = activeCollector === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectRecentCollector(id)}
                          className={cn(
                            "flex w-full items-center justify-between rounded-sm px-2 py-1 text-left font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            selected
                              ? "bg-primary/15 text-accent"
                              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                          )}
                        >
                          <span className="truncate">{id}</span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Compact Cmd+K trigger */}
        <button
          type="button"
          onClick={openMenu}
          aria-label="Open command menu"
          title="Command Palette (⌘K)"
          className="inline-flex h-7 items-center justify-center rounded-md border border-border bg-background/60 px-2 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar"
        >
          &#8984;K
        </button>
      </div>
    </header>
  );
}
