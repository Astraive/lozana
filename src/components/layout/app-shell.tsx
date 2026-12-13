import { lazy, Suspense, useState, useCallback, useRef, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { Sidebar, SidebarNavContent } from "@/components/layout/sidebar"
import { CommandMenuProvider, useCommandMenu } from "@/components/layout/command-menu-context"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Menu } from "lucide-react"

const MOBILE_DRAWER_ID = "mobile-navigation-drawer"

const LazyCommandMenu = lazy(() =>
  import("@/components/layout/command-menu").then((mod) => ({
    default: mod.CommandMenu,
  }))
)

function CommandMenuSlot() {
  const { open } = useCommandMenu()
  if (!open) return null

  return (
    <Suspense fallback={null}>
      <LazyCommandMenu />
    </Suspense>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [openPathname, setOpenPathname] = useState<string | null>(null)
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const sidebarOpen = openPathname === pathname

  const toggleSidebar = useCallback(
    () => setOpenPathname((prev) => (prev === pathname ? null : pathname)),
    [pathname],
  )
  const closeSidebar = useCallback(() => setOpenPathname(null), [])
  const handleSidebarOpenChange = useCallback(
    (open: boolean) => setOpenPathname(open ? pathname : null),
    [pathname],
  )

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
            onClick={toggleSidebar}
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
        <div className="flex h-full flex-col pt-12 lg:ml-56 lg:pt-0">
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
