import { useEffect, useReducer, useRef, useCallback } from "react"
import { useCommandMenu } from "@/components/layout/command-menu-context"
import { useNavigate } from "react-router-dom"
import { cn } from "@/lib/cn"
import { isCommandPaletteShortcut } from "@/lib/ui-utils"
import {
  createInitialMenuState,
  menuReducer,
} from "@/components/layout/command-menu-state"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAppStore, type Environment } from "@/stores/app.store"
import {
  Search,
  LayoutDashboard,
  GitBranch,
  AlertTriangle,
  Server,
  Bell,
  LayoutGrid,
  ListChecks,
  Activity,
  BrainCircuit,
  Settings,
  PanelLeft,
  Layers,
  Check,
} from "lucide-react"
interface Command {
  id: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  href?: string
  environment?: Environment
  action?: "toggle-sidebar"
  keywords?: string[]
  category: string
}

const COMMANDS: Command[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, href: "/", category: "Navigation" },
  { id: "explore", label: "Explore Events", icon: Search, href: "/explore", category: "Navigation" },
  { id: "traces", label: "Search Traces", icon: GitBranch, href: "/traces", category: "Navigation" },
  { id: "errors", label: "View Errors", icon: AlertTriangle, href: "/errors", category: "Navigation" },
  { id: "services", label: "Services", icon: Server, href: "/services", category: "Navigation" },
  { id: "incidents", label: "Cortex Incidents & RCA", icon: BrainCircuit, href: "/incidents", category: "Intelligence" },
  { id: "alerts", label: "Alerts & Monitors", icon: Bell, href: "/alerts", category: "Intelligence" },
  { id: "dashboards", label: "Dashboards", icon: LayoutGrid, href: "/dashboards", category: "Navigation" },
  { id: "queries", label: "Saved Queries", icon: ListChecks, href: "/queries", category: "Navigation" },
  { id: "collector", label: "Collector Health", icon: Activity, href: "/collector", category: "System" },
  { id: "settings", label: "Settings", icon: Settings, href: "/settings", category: "System" },
  {
    id: "toggle-sidebar",
    label: "Toggle Sidebar",
    icon: PanelLeft,
    action: "toggle-sidebar",
    keywords: ["sidebar", "collapse", "expand", "rail", "layout"],
    category: "Layout",
  },
  {
    id: "env-all",
    label: "Environment: All",
    icon: Layers,
    environment: "all",
    keywords: ["environment", "env", "all", "tenancy", "scope"],
    category: "Environment",
  },
  {
    id: "env-production",
    label: "Environment: Production",
    icon: Layers,
    environment: "production",
    keywords: ["environment", "env", "production", "prod", "tenancy", "scope"],
    category: "Environment",
  },
  {
    id: "env-staging",
    label: "Environment: Staging",
    icon: Layers,
    environment: "staging",
    keywords: ["environment", "env", "staging", "stage", "tenancy", "scope"],
    category: "Environment",
  },
  {
    id: "env-dev",
    label: "Environment: Dev",
    icon: Layers,
    environment: "dev",
    keywords: ["environment", "env", "dev", "development", "tenancy", "scope"],
    category: "Environment",
  },
]

export function CommandMenu() {
  const [state, dispatch] = useReducer(menuReducer, undefined, createInitialMenuState)
  const { open, setOpen, toggleMenu } = useCommandMenu()
  const activeEnvironment = useAppStore((s) => s.activeEnvironment)
  const setActiveEnvironment = useAppStore((s) => s.setActiveEnvironment)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const { filter, activeIndex } = state
  const navigate = useNavigate()
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    dispatch({ type: "setOpen", open })
  }, [open])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isCommandPaletteShortcut(e)) {
        e.preventDefault()
        toggleMenu()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [toggleMenu])


  // Filter commands
  const normalizedFilter = filter.trim().toLowerCase()
  const filtered = COMMANDS.filter((cmd) => {
    if (!normalizedFilter) return true
    if (cmd.label.toLowerCase().includes(normalizedFilter)) return true
    return cmd.keywords?.some((kw) => kw.includes(normalizedFilter)) ?? false
  })


  // Scroll active item into view
  useEffect(() => {
    const el = itemRefs.current[activeIndex]
    if (el) {
      el.scrollIntoView?.({ block: "nearest" })
    }
  }, [activeIndex])

  const executeCommand = useCallback(
    (cmd: Command) => {
      if (cmd.href) {
        navigate(cmd.href)
      } else if (cmd.action === "toggle-sidebar") {
        toggleSidebar()
      } else if (cmd.environment) {
        setActiveEnvironment(cmd.environment)
      }
      setOpen(false)
      dispatch({ type: "close" })
    },
    [navigate, setActiveEnvironment, setOpen, toggleSidebar]
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault()
          dispatch({ type: "setActiveIndex", activeIndex: Math.min(activeIndex + 1, filtered.length - 1) })
          break
        case "ArrowUp":
          e.preventDefault()
          dispatch({ type: "setActiveIndex", activeIndex: Math.max(activeIndex - 1, 0) })
          break
        case "Enter":
          e.preventDefault()
          if (filtered[activeIndex]) {
            executeCommand(filtered[activeIndex])
          }
          break
        case "Escape":
          setOpen(false)
          dispatch({ type: "close" })
          break
      }
    },
    [filtered, activeIndex, executeCommand, setOpen]
  )
  // Group filtered commands by category
  const grouped = filtered.reduce<Record<string, Command[]>>((acc, cmd) => {
    if (!acc[cmd.category]) acc[cmd.category] = []
    acc[cmd.category].push(cmd)
    return acc
  }, {})

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        dispatch({ type: "setOpen", open: nextOpen })
      }}
    >
      <DialogContent className="overflow-hidden border-border bg-card p-0 shadow-2xl shadow-black/40 sm:max-w-lg">
        <DialogHeader className="sr-only">
          <DialogTitle>Command Menu</DialogTitle>
        </DialogHeader>

        {/* Search input */}
        <div className="flex items-center border-b border-border py-2 pl-3 pr-12">
          <div className="relative flex flex-1 items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={filter}
              onChange={(e) => {
                dispatch({ type: "setFilter", filter: e.target.value })
              }}
              onKeyDown={handleKeyDown}
              placeholder="Type a command..."
              className="h-9 rounded-md border-transparent bg-transparent pl-9 pr-3 text-sm shadow-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0"
              autoFocus
              role="combobox"
              aria-expanded={open}
              aria-controls="command-menu-listbox"
              aria-autocomplete="list"
              aria-activedescendant={
                filtered[activeIndex]
                  ? `command-option-${filtered[activeIndex].id}`
                  : undefined
              }
            />
          </div>
        </div>

        {/* Results list */}
        <div
          ref={listRef}
          id="command-menu-listbox"
          role="listbox"
          aria-label="Commands"
          tabIndex={-1}
          className="max-h-72 overflow-y-auto p-1.5"
        >
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <Search className="mx-auto mb-2 h-5 w-5 text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">
                {filter ? `No commands matching "${filter}"` : "No commands available"}
              </p>
            </div>
          ) : (
            Object.entries(grouped).map(([category, cmds]) => (
              <div key={category} role="group" aria-label={category}>
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {category}
                </div>
                <ul role="presentation">
                  {cmds.map((cmd) => {
                    const index = filtered.indexOf(cmd)
                    return (
                      <li key={cmd.id} role="presentation">
                        <button
                          ref={(el) => { itemRefs.current[index] = el }}
                          type="button"
                          id={`command-option-${cmd.id}`}
                          role="option"
                          tabIndex={-1}
                          aria-selected={index === activeIndex}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors duration-75",
                            index === activeIndex
                              ? "bg-primary/10 text-foreground"
                              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                          )}
                          onClick={() => executeCommand(cmd)}
                          onMouseEnter={() => dispatch({ type: "setActiveIndex", activeIndex: index })}
                        >
                          <cmd.icon
                            className={cn(
                              "h-4 w-4 shrink-0",
                              index === activeIndex ? "text-primary" : "text-muted-foreground"
                            )}
                          />
                          <span className="flex-1 truncate">{cmd.label}</span>
                          {cmd.environment && cmd.environment === activeEnvironment && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Active" />
                          )}
                          {cmd.action === "toggle-sidebar" && index !== activeIndex && (
                            <kbd className="hidden h-5 select-none items-center rounded border border-border bg-background px-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                              &#8984;B
                            </kbd>
                          )}
                          {index === activeIndex && (
                            <kbd className="hidden h-5 select-none items-center rounded border border-border bg-background px-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                              Enter
                            </kbd>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))
          )}
        </div>

        {/* Footer hint */}
        <div className="flex items-center gap-3 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <kbd className="inline-flex h-4 items-center rounded border border-border bg-muted/50 px-1 font-mono text-[10px]">
              &uarr;&darr;
            </kbd>
            navigate
          </span>
          <span className="flex items-center gap-1">
            <kbd className="inline-flex h-4 items-center rounded border border-border bg-muted/50 px-1 font-mono text-[10px]">
              &crarr;
            </kbd>
            select
          </span>
          <span className="flex items-center gap-1">
            <kbd className="inline-flex h-4 items-center rounded border border-border bg-muted/50 px-1 font-mono text-[10px]">
              esc
            </kbd>
            close
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
