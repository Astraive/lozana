import { useEffect, useCallback } from "react"
import { Link, useLocation } from "react-router-dom"
import { cn } from "@/lib/cn"
import { APP_VERSION } from "@/lib/version"
import { useCollectorHealth } from "@/lib/hooks"
import { useCommandMenu } from "@/components/layout/command-menu-context"
import { NAV_ITEMS } from "@/components/layout/nav-items"
import { useAppStore } from "@/stores/app.store"
import {
  Activity,
  X,
  Command,
} from "lucide-react"

interface SidebarProps {
  open: boolean
  onClose: () => void
}

export function Sidebar({ open, onClose }: SidebarProps) {
  const { pathname } = useLocation()
  const health = useCollectorHealth()
  const { openMenu } = useCommandMenu()
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const isOnline = health.isSuccess && health.data?.status === "ok"
  const statusLabel = isOnline
    ? "System Online"
    : health.isLoading
    ? "Connecting..."
    : "System Offline"

  // Close sidebar on Escape (mobile)
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    },
    [onClose]
  )

  // Close sidebar on route change (mobile)
  useEffect(() => {
    onClose()
  }, [pathname, onClose])

  return (
    <aside
      data-collapsed={sidebarCollapsed ? "true" : "false"}
      className={cn(
        "fixed inset-y-0 left-0 z-40 flex w-56 flex-col border-r border-sidebar-border bg-sidebar transition-[width,transform] duration-200 ease-in-out lg:translate-x-0",
        sidebarCollapsed ? "lg:w-14" : "lg:w-56",
        open ? "translate-x-0" : "-translate-x-full"
      )}
      onKeyDown={handleKeyDown}
    >
      {/* Depth gradient overlay */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/[0.03] via-transparent to-transparent"
        aria-hidden="true"
      />

      {/* Logo area */}
      <div
        className={cn(
          "relative flex h-12 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4 lg:h-11",
          sidebarCollapsed && "lg:justify-center lg:px-0"
        )}
      >
        <div
          title={sidebarCollapsed ? `Lozana v${APP_VERSION}` : undefined}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/15"
        >
          <Activity className="h-4 w-4 text-primary" />
        </div>
        <span
          className={cn(
            "text-base font-bold tracking-tight text-sidebar-foreground",
            sidebarCollapsed && "lg:hidden"
          )}
        >
          Lozana
        </span>
        <span
          className={cn(
            "ml-auto rounded-full bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary",
            sidebarCollapsed && "lg:hidden"
          )}
        >
          v{APP_VERSION}
        </span>
        {/* Close button -- mobile only */}
        <button
          onClick={onClose}
          className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Navigation -- scrollable if items overflow */}
      <nav
        className={cn("flex-1 overflow-y-auto px-2 py-2", sidebarCollapsed && "lg:px-1.5")}
        role="navigation"
        aria-label="Main navigation"
      >
        <ul className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const isActive =
              pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(item.href))
            return (
              <li key={item.href}>
                <Link
                  to={item.href}
                  aria-label={item.label}
                  title={sidebarCollapsed ? item.label : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar",
                    sidebarCollapsed && "lg:justify-center lg:gap-0 lg:px-0",
                    isActive
                      ? "bg-primary/15 font-semibold text-primary"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                  )}
                >
                  {/* Active left accent bar */}
                  {isActive && (
                    <span
                      className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary"
                      aria-hidden="true"
                    />
                  )}
                  <item.icon
                    className={cn(
                      "h-4 w-4 shrink-0 transition-colors duration-150",
                      isActive
                        ? "text-primary"
                        : "text-muted-foreground group-hover:text-foreground"
                    )}
                  />
                  <span className={cn("truncate", sidebarCollapsed && "lg:hidden")}>
                    {item.label}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      {/* Bottom status area */}
      <div
        className={cn(
          "relative shrink-0 border-t border-sidebar-border px-4 py-3",
          sidebarCollapsed && "lg:flex lg:flex-col lg:items-center lg:px-2 lg:py-2.5"
        )}
      >
        {/* Cmd+K hint -- opens the shared command menu directly */}
        <button
          type="button"
          onClick={openMenu}
          title={sidebarCollapsed ? "Command Palette (⌘K)" : undefined}
          aria-label={sidebarCollapsed ? "Open command menu (⌘K)" : undefined}
          className={cn(
            "mb-2 flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            sidebarCollapsed && "lg:h-8 lg:w-8 lg:justify-center lg:border lg:border-border lg:bg-background/60 lg:p-0 lg:text-primary"
          )}
        >
          <Command className="h-3.5 w-3.5 shrink-0" />
          <span className={cn(sidebarCollapsed && "lg:hidden")}>Press</span>
          <kbd
            className={cn(
              "inline-flex h-5 items-center rounded border border-border bg-muted/50 px-1.5 font-mono text-[10px] font-medium text-muted-foreground",
              sidebarCollapsed && "lg:hidden"
            )}
          >
            <span className="text-xs">&#8984;</span>K
          </kbd>
          <span className={cn(sidebarCollapsed && "lg:hidden")}>to search</span>
        </button>
        {/* System status */}
        <div
          title={sidebarCollapsed ? statusLabel : undefined}
          aria-label={sidebarCollapsed ? statusLabel : undefined}
          className={cn(
            "flex items-center gap-2 px-1 text-xs text-muted-foreground",
            sidebarCollapsed && "lg:justify-center lg:px-0 lg:py-0.5"
          )}
        >
          <span className="relative flex h-2 w-2 shrink-0">
            {isOnline && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60 opacity-75" />
            )}
            <span className={cn(
              "relative inline-flex h-2 w-2 rounded-full",
              isOnline ? "bg-primary" : health.isLoading ? "bg-yellow-500" : "bg-destructive"
            )} />
          </span>
          <span className={cn(sidebarCollapsed && "lg:hidden")}>{statusLabel}</span>
        </div>
      </div>
    </aside>
  )
}
