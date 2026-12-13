import {
  LayoutDashboard,
  Search,
  GitBranch,
  AlertTriangle,
  Server,
  Bell,
  LayoutGrid,
  ListChecks,
  Activity,
  BrainCircuit,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/explore", label: "Explore", icon: Search },
  { href: "/traces", label: "Traces", icon: GitBranch },
  { href: "/errors", label: "Errors", icon: AlertTriangle },
  { href: "/services", label: "Services", icon: Server },
  { href: "/incidents", label: "Incidents", icon: BrainCircuit },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/dashboards", label: "Dashboards", icon: LayoutGrid },
  { href: "/queries", label: "Queries", icon: ListChecks },
  { href: "/collector", label: "Collector", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function getRouteTitle(pathname: string): string {
  const match = NAV_ITEMS.find(
    (item) =>
      pathname === item.href ||
      (item.href !== "/" && pathname.startsWith(item.href))
  );
  return match?.label ?? "Lozana";
}
