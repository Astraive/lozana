import { useEffect, useRef } from "react";
import { matchPath } from "react-router-dom";

export const APP_TITLE_SUFFIX = "Lozana";
export const NOT_FOUND_PAGE_TITLE = "Page Not Found";

export interface RouteTitleEntry {
  readonly path: string;
  readonly title: string;
}

export const ROUTE_TITLES: readonly RouteTitleEntry[] = [
  { path: "/settings", title: "Settings" },
  { path: "/", title: "Overview" },
  { path: "/explore", title: "Explore" },
  { path: "/traces", title: "Traces" },
  { path: "/errors", title: "Errors" },
  { path: "/services", title: "Services" },
  { path: "/dashboards", title: "Dashboards" },
  { path: "/queries", title: "Saved Queries" },
  { path: "/alerts", title: "Alerts" },
  { path: "/collector", title: "Collector & Live Tail" },
  { path: "/incidents", title: "Incidents" },
] as const;

export function formatDocumentTitle(pageTitle: string): string {
  const trimmed = pageTitle.trim();
  return trimmed ? `${trimmed} - ${APP_TITLE_SUFFIX}` : APP_TITLE_SUFFIX;
}

export function resolveRouteTitle(pathname: string): string {
  for (const route of ROUTE_TITLES) {
    if (matchPath({ path: route.path, end: true }, pathname)) {
      return formatDocumentTitle(route.title);
    }
  }
  return formatDocumentTitle(NOT_FOUND_PAGE_TITLE);
}

/**
 * Refines `document.title` with dynamic entity context (for example an active
 * dashboard name, trace ID prefix, or Cortex incident title) and restores the
 * base route title when cleared or on unmount.
 */
export function useDocumentTitle(
  title?: string | null,
  fallbackTitle?: string,
): void {
  const initialTitleRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;

    if (initialTitleRef.current === null) {
      initialTitleRef.current = document.title;
    }

    const restoreTitle = fallbackTitle
      ? formatDocumentTitle(fallbackTitle)
      : initialTitleRef.current;

    const trimmed = title?.trim();
    document.title = trimmed ? formatDocumentTitle(trimmed) : restoreTitle;

    return () => {
      document.title = restoreTitle;
    };
  }, [title, fallbackTitle]);
}
