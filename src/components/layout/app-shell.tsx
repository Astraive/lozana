import { lazy, Suspense, useState, useCallback, useEffect, useRef, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { Sidebar, SidebarNavContent } from "@/components/layout/sidebar"
import { AnalyticalControlBar } from "@/components/layout/analytical-control-bar"
import { DesktopContextBar } from "@/components/layout/desktop-context-bar"
import { CommandMenuProvider, useCommandMenu } from "@/components/layout/command-menu-context"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { cn } from "@/lib/cn"
import { isAnalyticalRoute } from "@/lib/time-range"
import { isSidebarToggleShortcut } from "@/lib/ui-utils"
import { useAppStore } from "@/stores/app.store"
import { Menu } from "lucide-react"

const MOBILE_DRAWER_ID = "mobile-navigation-drawer"

const LazyCommandMenu = lazy(() =>
  import("@/components/layout/command-menu").then((mod) => ({
    default: mod.CommandMenu,
  }))
)

function CommandMenuSlot() {
  const { open, setOpen } = useCommandMenu()
  if (!open) return null

  return (
    <ErrorBoundary
      fallback={
        <div className="fixed bottom-4 right-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-md border bg-card p-4 text-card-foreground shadow-lg">
          <p role="alert" className="text-sm font-semibold">Search didn’t load.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Keep using Lozana or reload the page to try again.
          </p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Dismiss search error
            </Button>
            {/* React.lazy retains failed imports, so an in-place remount is not a retry. */}
            <Button type="button" size="sm" onClick={() => window.location.reload()}>
              Reload to retry
            </Button>
          </div>
        </div>
      }
    >
      <Suspense fallback={null}>
        <LazyCommandMenu />
      </Suspense>
    </ErrorBoundary>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [openPathname, setOpenPathname] = useState<string | null>(null)
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const sidebarOpen = openPathname === pathname
  const showAnalyticalBar = isAnalyticalRoute(pathname)
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const toggleDesktopSidebar = useAppStore((s) => s.toggleSidebar)

  const toggleMobileSidebar = useCallback(
    () => setOpenPathname((prev) => (prev === pathname ? null : pathname)),
    [pathname],
  )
  const closeSidebar = useCallback(() => setOpenPathname(null), [])
  const handleSidebarOpenChange = useCallback(
    (open: boolean) => setOpenPathname(open ? pathname : null),
    [pathname],
  )

  // Toggle desktop sidebar on Cmd/Ctrl+B (outside inputs and editors)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isSidebarToggleShortcut(e)) {
        e.preventDefault()
        toggleDesktopSidebar()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [toggleDesktopSidebar])

  return (
    <CommandMenuProvider>
      <div className="relative h-screen overflow-hidden bg-background">
        {/* Skip-to-content for keyboard users */}
        <a
          href="#main-content"
          className="fixed left-4 top-4 z-[100] -translate-y-20 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg transition-transform focus:translate-y-0 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
        >
          Skip to content
        </a>

        {/* Desktop sidebar -- static aside at lg and above */}
        <Sidebar />

        {/* Mobile navigation drawer -- modal Sheet below lg */}
        <Sheet open={sidebarOpen} onOpenChange={handleSidebarOpenChange}>
          <SheetContent
            id={MOBILE_DRAWER_ID}
            side="left"
            finalFocus={mobileMenuTriggerRef}
            className="flex w-56 flex-col border-r border-sidebar-border bg-sidebar p-0 sm:max-w-[14rem] lg:hidden"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Navigation</SheetTitle>
              <SheetDescription>Primary application navigation</SheetDescription>
            </SheetHeader>
            <SidebarNavContent inDrawer onNavigate={closeSidebar} />
          </SheetContent>
        </Sheet>

        {/* Mobile topbar -- only visible below lg to house hamburger */}
        <header className="fixed inset-x-0 top-0 z-20 flex h-12 items-center border-b border-border bg-background/80 px-4 backdrop-blur-md lg:hidden">
          <button
            ref={mobileMenuTriggerRef}
            type="button"
            onClick={toggleMobileSidebar}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            aria-label="Toggle sidebar"
            aria-expanded={sidebarOpen}
            aria-controls={MOBILE_DRAWER_ID}
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="ml-3 text-sm font-semibold tracking-tight text-foreground">
            Lozana
          </span>
        </header>

        {/* Main content area -- offset by sidebar width on desktop, by mobile topbar height on mobile */}
        <div
          data-testid="app-shell-content"
          className={cn(
            "flex h-full flex-col pt-12 transition-[margin] duration-200 ease-in-out lg:pt-0",
            sidebarCollapsed ? "lg:ml-14" : "lg:ml-56"
          )}
        >
          {/* Persistent 44px desktop context bar */}
          <DesktopContextBar />
          {showAnalyticalBar && <AnalyticalControlBar />}
          {/* Scrollable content area */}
          <main id="main-content" className="flex-1 overflow-y-auto" tabIndex={-1}>
            <div className="mx-auto w-full max-w-[1600px] p-4 lg:p-6">
              {children}
            </div>
          </main>
        </div>

        <CommandMenuSlot />
      </div>
    </CommandMenuProvider>
  )
}
