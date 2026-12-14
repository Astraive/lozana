import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useDistinctServices,
  useServiceGraph,
  useTopServices,
} from "@/lib/hooks";
import { errorMessage } from "@/lib/page-logic";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
import {
  ServiceRootPicker,
  type DiscoveredService,
} from "@/components/topology/ServiceRootPicker";
import { buildServiceExploreHref } from "@/lib/lql/explore-links";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Server,
  AlertCircle,
  Search,
  ArrowRight,
  Network,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  X,
} from "lucide-react";
import type { ServiceNode } from "@/types/cortex";

const DEPTH_OPTIONS = [1, 2, 3, 4] as const;
const DEFAULT_DEPTH = 2;
const QUICK_PICK_LIMIT = 6;

function parseDepth(raw: string | null): number {
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 4) {
    return parsed;
  }
  return DEFAULT_DEPTH;
}

function parseTab(raw: string | null): "topology" | "grid" {
  return raw === "grid" ? "grid" : "topology";
}

export default function ServicesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [breadcrumbs, setBreadcrumbs] = useState<string[]>([]);

  const serviceRoot = (searchParams.get("service") || "").trim();
  const selectedNodeId = (searchParams.get("selected") || "").trim();
  const activeTab = parseTab(searchParams.get("tab"));
  const depth = parseDepth(searchParams.get("depth"));

  const topServicesQuery = useTopServices(20);
  const distinctServicesQuery = useDistinctServices();

  const discoveredServices: DiscoveredService[] = useMemo(() => {
    const merged: DiscoveredService[] = [];
    const seen = new Set<string>();

    for (const row of topServicesQuery.data?.rows ?? []) {
      const name = String(row.service || "").trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const count = Number(row.event_count);
      merged.push({
        name,
        eventCount: Number.isFinite(count) ? count : undefined,
      });
    }

    for (const rawName of distinctServicesQuery.data ?? []) {
      const name = String(rawName || "").trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      merged.push({ name });
    }

    return merged;
  }, [topServicesQuery.data?.rows, distinctServicesQuery.data]);

  const topAutoService = discoveredServices[0]?.name ?? "";

  // Auto-select the highest-volume active service when opened without a `service` query param.
  useEffect(() => {
    if (serviceRoot || !topAutoService) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("service", topAutoService);
    setSearchParams(nextParams, { replace: true });
  }, [serviceRoot, topAutoService, searchParams, setSearchParams]);

  const graphQuery = useServiceGraph(serviceRoot, depth);
  const graph = graphQuery.data;

  const filteredServices = (graph?.nodes ?? []).filter((service) =>
    service.name.toLowerCase().includes(search.toLowerCase()),
  );

  const quickPickServices = useMemo(() => {
    const base = discoveredServices.slice(0, QUICK_PICK_LIMIT).map((s) => s.name);
    if (serviceRoot && !base.includes(serviceRoot)) {
      return [serviceRoot, ...base.slice(0, QUICK_PICK_LIMIT - 1)];
    }
    return base;
  }, [discoveredServices, serviceRoot]);

  const updateParams = (
    mutate: (params: URLSearchParams) => void,
    options?: { replace?: boolean },
  ) => {
    const nextParams = new URLSearchParams(searchParams);
    mutate(nextParams);
    setSearchParams(nextParams, options);
  };

  const handleSelectRoot = (nextRoot: string, mode: "reset" | "push" = "reset") => {
    const cleaned = nextRoot.trim();
    if (!cleaned) return;

    if (mode === "push" && serviceRoot && serviceRoot !== cleaned) {
      setBreadcrumbs((prev) => {
        const base = prev.length === 0 ? [serviceRoot] : prev;
        const existingIdx = base.indexOf(cleaned);
        if (existingIdx >= 0) return base.slice(0, existingIdx + 1);
        return [...base, cleaned];
      });
    } else if (mode === "reset") {
      setBreadcrumbs([]);
    }

    updateParams((params) => {
      params.set("service", cleaned);
      params.delete("selected");
    });
  };

  const handleBreadcrumbClick = (targetService: string, idx: number) => {
    setBreadcrumbs((prev) => (idx === 0 ? [] : prev.slice(0, idx + 1)));
    updateParams((params) => {
      params.set("service", targetService);
      params.delete("selected");
    });
  };

  const handleSelectNode = (node: ServiceNode | null) => {
    updateParams((params) => {
      if (node) {
        params.set("selected", node.name);
      } else {
        params.delete("selected");
      }
    });
  };

  const handleSetTab = (tab: "topology" | "grid") => {
    updateParams((params) => {
      if (tab === "topology") {
        params.delete("tab");
      } else {
        params.set("tab", tab);
      }
    });
  };

  const handleSetDepth = (nextDepth: number) => {
    updateParams((params) => {
      if (nextDepth === DEFAULT_DEPTH) {
        params.delete("depth");
      } else {
        params.set("depth", String(nextDepth));
      }
    });
  };

  const isDiscovering =
    topServicesQuery.isLoading && distinctServicesQuery.isLoading && discoveredServices.length === 0;
  const discoveryFailed =
    discoveredServices.length === 0 &&
    !isDiscovering &&
    (distinctServicesQuery.isError || topServicesQuery.isError);
  return (
    <div className="space-y-5 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center text-primary">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Services & Topology Map</h1>
            <p className="text-xs text-muted-foreground">
              Choose a root service to view its dependency topology and telemetry from Cortex.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative w-56">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              aria-label="Search services"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search services..."
              className={`pl-8 text-xs h-8 ${search ? "pr-7 border-primary/60" : ""}`}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 bg-card border border-border p-0.5 rounded-md">
            <button
              type="button"
              onClick={() => handleSetTab("topology")}
              className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                activeTab === "topology"
                  ? "bg-primary/20 text-foreground border border-primary/40 shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Topology Graph
            </button>
            <button
              type="button"
              onClick={() => handleSetTab("grid")}
              className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                activeTab === "grid"
                  ? "bg-primary/20 text-foreground border border-primary/40 shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Service Cards ({filteredServices.length})
            </button>
          </div>
        </div>
      </div>

      {/* Control Row: Root Service Picker, Depth Selector, Quick-Pick Chips */}
      <div className="flex flex-wrap items-center gap-3">
        <ServiceRootPicker
          value={serviceRoot}
          services={discoveredServices}
          isLoading={isDiscovering}
          onSelect={(svc) => handleSelectRoot(svc, "reset")}
        />

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Topology depth ${depth}`}
            className="flex items-center gap-1.5 bg-card border border-border hover:border-primary/50 rounded-md px-3 h-8 text-xs text-foreground transition-colors"
          >
            <span className="text-muted-foreground">Depth:</span>
            <span className="font-mono font-medium">{depth}</span>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[6.5rem]">
            {DEPTH_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option}
                onClick={() => handleSetDepth(option)}
                className={`text-xs font-mono justify-between ${
                  option === depth ? "text-primary font-semibold" : ""
                }`}
              >
                <span>Depth {option}</span>
                {option === depth && <span>✓</span>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {quickPickServices.length > 0 && (
          <>
            <div className="h-4 w-px bg-border mx-0.5 hidden sm:block" />
            <div
              className="flex items-center gap-1.5 flex-wrap"
              aria-label="Quick-pick services"
            >
              {quickPickServices.map((svcName) => {
                const isActive = svcName === serviceRoot;
                const isSearchHit =
                  search.trim().length > 0 &&
                  svcName.toLowerCase().includes(search.trim().toLowerCase());
                return (
                  <button
                    key={svcName}
                    type="button"
                    onClick={() => handleSelectRoot(svcName, "reset")}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isActive
                        ? "bg-primary text-primary-foreground border border-primary font-medium shadow-sm"
                        : isSearchHit
                        ? "bg-card text-amber-300 border border-amber-500/50 hover:border-amber-400"
                        : "bg-card text-muted-foreground border border-border hover:text-foreground hover:border-primary/40"
                    }`}
                  >
                    {svcName}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Re-root Breadcrumb Trail */}
      {breadcrumbs.length > 1 && (
        <nav
          aria-label="Topology root breadcrumb"
          className="flex items-center gap-1 text-xs font-mono text-muted-foreground flex-wrap"
        >
          <span className="text-[11px] font-sans mr-1">Trail:</span>
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <span key={`${crumb}-${idx}`} className="inline-flex items-center gap-1">
                {idx > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground/70" />}
                {isLast ? (
                  <span className="text-foreground font-semibold">{crumb}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleBreadcrumbClick(crumb, idx)}
                    className="hover:text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-0.5"
                  >
                    {crumb}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {/* Main Content */}
      {!serviceRoot ? (
        <Card className="min-h-[420px] bg-card border-border">
          <CardContent className="h-full min-h-[420px] flex flex-col items-center justify-center gap-3 text-center">
            {isDiscovering ? (
              <>
                <RefreshCw className="h-6 w-6 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">
                  Discovering active services from Collector…
                </p>
              </>
            ) : discoveryFailed ? (
              <>
                <AlertCircle className="h-7 w-7 text-destructive" />
                <div>
                  <p className="text-sm font-semibold">Service discovery unavailable</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Could not load active services from the collector. You can still enter a root service name in the Root service picker above to query Cortex directly.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void topServicesQuery.refetch?.();
                    void distinctServicesQuery.refetch?.();
                  }}
                  className="gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </>
            ) : (
              <>
                <Network className="h-8 w-8 text-muted-foreground" />
                <div>
                  <p className="text-sm font-semibold">Choose a topology root</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Cortex returns a graph rooted at one service. Select a discovered service or type a service name in the Root service picker above.
                  </p>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : graphQuery.isLoading ? (
        <Card className="min-h-[420px] bg-card border-border">
          <CardContent className="h-full min-h-[420px] flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <RefreshCw className="h-5 w-5 animate-spin" />
            <p className="text-sm">Loading service topology from Cortex…</p>
          </CardContent>
        </Card>
      ) : graphQuery.error ? (
        <Card className="min-h-[420px] bg-card border-destructive/40">
          <CardContent
            role="alert"
            className="h-full min-h-[420px] flex flex-col items-center justify-center gap-3 text-center"
          >
            <AlertCircle className="h-7 w-7 text-destructive" />
            <div>
              <p className="text-sm font-semibold">Service topology unavailable</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {errorMessage(
                  graphQuery.error,
                  "Cortex did not return a service graph for the active scope.",
                )}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => graphQuery.refetch()} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : !graph || graph.nodes.length === 0 ? (
        <Card className="min-h-[420px] bg-card border-border">
          <CardContent className="h-full min-h-[420px] flex flex-col items-center justify-center gap-3 text-center">
            <Network className="h-8 w-8 text-muted-foreground" />
            <div>
              <p className="text-sm font-semibold">No service topology reported</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Cortex returned no service nodes for the active collector and environment.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : activeTab === "topology" ? (
        <ServiceTopologyGraph
          graph={graph}
          rootService={serviceRoot}
          selectedNodeId={selectedNodeId}
          search={search}
          onSelectService={handleSelectNode}
          onRerootService={(svc) => handleSelectRoot(svc, "push")}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredServices.map((svc) => (
            <Link
              key={svc.id}
              to={buildServiceExploreHref(svc.name)}
              className="block rounded-xl group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Card className="bg-card border-border hover:border-primary/40 transition-all shadow-sm h-full">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <h2 className="text-sm font-bold font-mono group-hover:text-primary transition-colors">
                        {svc.name}
                      </h2>
                      {svc.version && (
                        <span className="text-[10px] text-muted-foreground font-mono">v{svc.version}</span>
                      )}
                    </div>
                    <Badge
                      variant="outline"
                      className={`text-[10px] capitalize font-mono ${
                        svc.health === "failing"
                          ? "text-red-400 border-red-500/30 bg-red-500/10"
                          : svc.health === "degraded"
                          ? "text-amber-400 border-amber-500/30 bg-amber-500/10"
                          : svc.health === "healthy"
                          ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                          : "text-muted-foreground"
                      }`}
                    >
                      {svc.health}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-border/50">
                    <div className="space-y-0.5">
                      <span className="text-[9px] uppercase text-muted-foreground font-semibold block">Throughput</span>
                      <span className="text-xs font-bold font-mono">{svc.request_rate}/s</span>
                    </div>
                    <div className="space-y-0.5">
                      <span className="text-[9px] uppercase text-muted-foreground font-semibold block">P95 Latency</span>
                      <span className="text-xs font-bold font-mono">{svc.p95_latency_ms}ms</span>
                    </div>
                    <div className="space-y-0.5">
                      <span className="text-[9px] uppercase text-muted-foreground font-semibold block">Error Rate</span>
                      <span className={`text-xs font-bold font-mono ${svc.error_rate > 5 ? "text-red-400" : ""}`}>
                        {svc.error_rate}%
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 text-xs text-primary font-medium group-hover:underline">
                    <span>Explore Wide Events</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
          {filteredServices.length === 0 && (
            <Card className="col-span-full bg-card border-border">
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                No reported service matches “{search}”.
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
