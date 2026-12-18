import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Providers } from "./providers";
import { AppShell } from "@/components/layout/app-shell";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { LiveStatus } from "@/components/ui/live-status";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { isAuthenticated } from "@/lib/auth/auth.client";
import { buildRedirectTarget, saveRedirectTarget } from "@/lib/auth/redirect";
import { resolveRouteTitle } from "@/lib/document-title";
import { useAppStore } from "@/stores/app.store";

const LazyToaster = lazy(() =>
  import("@/components/ui/sonner").then((mod) => ({ default: mod.Toaster }))
);

export function DeferredToaster() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => setMounted(true), { timeout: 250 });
      return () => window.cancelIdleCallback(id);
    }
    const id = globalThis.setTimeout(() => setMounted(true), 0);
    return () => globalThis.clearTimeout(id);
  }, []);

  if (!mounted) return null;

  return (
    <Suspense fallback={null}>
      <LazyToaster />
    </Suspense>
  );
}

const OverviewPage = lazy(() => import("@/pages/overview"));
const ExplorePage = lazy(() => import("@/pages/explore"));
const TracesPage = lazy(() => import("@/pages/traces"));
const ErrorsPage = lazy(() => import("@/pages/errors"));
const ServicesPage = lazy(() => import("@/pages/services"));
const DashboardsPage = lazy(() => import("@/pages/dashboards"));
const QueriesPage = lazy(() => import("@/pages/queries"));
const AlertsPage = lazy(() => import("@/pages/alerts"));
const CollectorPage = lazy(() => import("@/pages/collector"));
const IncidentsPage = lazy(() => import("@/pages/incidents"));
const SettingsPage = lazy(() => import("@/pages/settings"));
const NotFoundPage = lazy(() => import("@/pages/not-found"));

export function PageLoader() {
  return (
    <LiveStatus busy className="flex h-full items-center justify-center">
      <div
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent"
      />
      <span className="sr-only">Loading page...</span>
    </LiveStatus>
  );
}

// `App` itself is outside the route elements, so its `children` reference is
// stable across navigation. Derive the reset key from the router location so
// the boundary actually clears when the user changes routes.
function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [resetCount, setResetCount] = useState(0);
  return (
    <ErrorBoundary
      resetKey={`${pathname}:${resetCount}`}
      onReturnHome={() => {
        if (pathname === "/") {
          setResetCount((count) => count + 1);
        } else {
          navigate("/");
        }
      }}
    >
      {children}
    </ErrorBoundary>
  );
}

/**
 * Client-side route gating (defense in depth). The backend is authoritative
 * for validating the API key; this guard only redirects users who have not
 * configured a collector credential. Settings stays public so a credential
 * can be entered there. Cortex is a separate trust domain with its own key.
 */
export function RequireAuth() {
  // Subscribe to the credential so the guard re-evaluates when it changes.
  const apiKey = useAppStore((state) => state.apiKey);
  const location = useLocation();
  const authed = Boolean(apiKey) && isAuthenticated();
  const redirectTarget = buildRedirectTarget(location);

  useEffect(() => {
    if (!authed && redirectTarget) {
      saveRedirectTarget(redirectTarget);
    }
  }, [authed, redirectTarget]);

  if (!authed) {
    return (
      <Navigate
        to="/settings"
        replace
        state={redirectTarget ? { from: redirectTarget } : undefined}
      />
    );
  }

  return <Outlet />;
}

export function RouteTitleSync() {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = resolveRouteTitle(pathname);
  }, [pathname]);

  return null;
}

export default function App() {
  return (
    <Providers>
      <ThemeProvider>
        <RouteTitleSync />
        <AppShell>
          <RoutedErrorBoundary>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public: credential configuration entry point. */}
                <Route path="/settings" element={<SettingsPage />} />
                <Route element={<RequireAuth />}>
                  <Route path="/" element={<OverviewPage />} />
                  <Route path="/explore" element={<ExplorePage />} />
                  <Route path="/traces" element={<TracesPage />} />
                  <Route path="/errors" element={<ErrorsPage />} />
                  <Route path="/services" element={<ServicesPage />} />
                  <Route path="/dashboards" element={<DashboardsPage />} />
                  <Route path="/queries" element={<QueriesPage />} />
                  <Route path="/alerts" element={<AlertsPage />} />
                  <Route path="/collector" element={<CollectorPage />} />
                  <Route path="/incidents" element={<IncidentsPage />} />
                </Route>
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </RoutedErrorBoundary>
        </AppShell>
        <DeferredToaster />
      </ThemeProvider>
    </Providers>
  );
}
