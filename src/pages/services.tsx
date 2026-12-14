import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useDistinctServices, useServiceGraph } from "@/lib/hooks";
import { errorMessage } from "@/lib/page-logic";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
import { buildServiceExploreHref } from "@/lib/lql/explore-links";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Server,
  AlertCircle,
  Search,
  ArrowRight,
  Network,
  RefreshCw,
} from "lucide-react";

export default function ServicesPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [serviceRootInput, setServiceRootInput] = useState("");
  const [serviceRoot, setServiceRoot] = useState("");
  const [activeTab, setActiveTab] = useState<"topology" | "grid">("topology");

  const distinctServicesQuery = useDistinctServices();
  const discoveredServices = distinctServicesQuery.data ?? [];
  const filteredDiscoveredServices = discoveredServices.filter((name) =>
    name.toLowerCase().includes(search.toLowerCase())
  );

  const graphQuery = useServiceGraph(serviceRoot);
  const graph = graphQuery.data;
  const filteredServices = (graph?.nodes ?? []).filter((service) =>
    service.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleSelectServiceRoot = (serviceName: string) => {
    setServiceRootInput(serviceName);
    setServiceRoot(serviceName);
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Services & Topology Map</h1>
            <p className="text-xs text-muted-foreground">
              Choose a root service to view its dependency topology and telemetry from Cortex.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-56">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search services..."
              className="pl-8 text-xs h-8"
            />
          </div>

          <div className="flex items-center gap-1 bg-muted p-0.5 rounded-md">
            <button
              onClick={() => setActiveTab("topology")}
              className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                activeTab === "topology" ? "bg-background shadow text-foreground" : "text-muted-foreground"
              }`}
            >
              Topology Graph
            </button>
            <button
              onClick={() => setActiveTab("grid")}
              className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                activeTab === "grid" ? "bg-background shadow text-foreground" : "text-muted-foreground"
              }`}
            >
              Service Cards ({filteredServices.length})
            </button>
          </div>
        </div>
      </div>

      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setServiceRoot(serviceRootInput.trim());
        }}
      >
        <Input
          aria-label="Topology root service"
          value={serviceRootInput}
          onChange={(event) => setServiceRootInput(event.target.value)}
          placeholder="Root service name"
          className="max-w-xs text-xs h-8"
        />
        <Button type="submit" size="sm" disabled={!serviceRootInput.trim()}>
          Load topology
        </Button>
      </form>

      {!serviceRoot ? (
        <Card className="min-h-[420px] bg-card border-border">
          <CardContent className="p-5 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/70">
              <h2 className="text-sm font-semibold tracking-tight">
                {distinctServicesQuery.isLoading
                  ? "Discovered Services"
                  : `Discovered Services (${filteredDiscoveredServices.length})`}
              </h2>
              <p className="text-xs text-muted-foreground">
                Select a service to load its Cortex dependency topology
              </p>
            </div>

            {distinctServicesQuery.isLoading ? (
              <div
                role="status"
                aria-label="Discovering active services"
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-border/70 bg-muted/20 p-4 space-y-4 animate-pulse"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-4 w-32 rounded bg-muted" />
                      <div className="h-5 w-16 rounded-full bg-muted" />
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-border/50">
                      <div className="h-3.5 w-20 rounded bg-muted" />
                      <div className="h-3.5 w-16 rounded bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : distinctServicesQuery.isError ? (
              <div className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-center">
                <AlertCircle className="h-7 w-7 text-destructive" />
                <div>
                  <p className="text-sm font-semibold">Service discovery unavailable</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Could not load active services from the collector. You can still enter a root service name above to query Cortex directly.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => distinctServicesQuery.refetch()}
                  className="gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </div>
            ) : discoveredServices.length === 0 ? (
              <div className="min-h-[300px] flex flex-col items-center justify-center gap-3 text-center">
                <Network className="h-8 w-8 text-muted-foreground" />
                <div>
                  <p className="text-sm font-semibold">No services discovered yet</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Cortex returns a graph rooted at one service. Enter a service name above to load its dependencies.
                  </p>
                </div>
              </div>
            ) : filteredDiscoveredServices.length === 0 ? (
              <div className="min-h-[300px] flex flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <p>No discovered service matches “{search}”.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredDiscoveredServices.map((serviceName) => (
                  <Card
                    key={serviceName}
                    className="bg-card/80 border-border hover:border-primary/60 transition-colors cursor-pointer group shadow-sm"
                    onClick={() => handleSelectServiceRoot(serviceName)}
                  >
                    <CardContent className="p-4 flex flex-col justify-between gap-4">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold font-mono text-foreground group-hover:text-primary transition-colors truncate">
                          {serviceName}
                        </h3>
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono text-muted-foreground shrink-0"
                        >
                          Active
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between pt-3 border-t border-border/60 text-xs">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleSelectServiceRoot(serviceName);
                          }}
                          className="font-medium text-primary hover:underline cursor-pointer"
                        >
                          Load topology
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            navigate(`/traces?service=${encodeURIComponent(serviceName)}`);
                          }}
                          className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                        >
                          View traces
                        </button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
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
        <ServiceTopologyGraph graph={graph} />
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
