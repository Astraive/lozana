import { useId, useState, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Focus,
  HelpCircle,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { buildServiceExploreHref } from "@/lib/lql/explore-links";
import {
  isEdgeInViewport,
  isPointInViewport,
  useSvgViewport,
} from "@/lib/svg-viewport";
import { useSvgGraphKeyboard } from "@/lib/use-svg-graph-keyboard";
import { ViewModeToggle } from "@/components/charts/ChartDataTable";
import type { ServiceGraph, ServiceNode } from "@/types/cortex";

const TOPOLOGY_BASE_WIDTH = 700;
const TOPOLOGY_BASE_HEIGHT = 440;
const TOPOLOGY_CULL_MARGIN = 60;

interface ServiceTopologyGraphProps {
  graph: ServiceGraph;
  onSelectService?: (service: ServiceNode) => void;
}

const GRAPH_LIST_OPTIONS = [
  { value: "graph", label: "Graph" },
  { value: "list", label: "List" },
] as const;

function HealthStatusIcon({ health }: { health: ServiceNode["health"] }) {
  switch (health) {
    case "healthy":
      return <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case "degraded":
      return <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case "failing":
      return <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />;
    default:
      return <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />;
  }
}

function SvgHealthGlyph({ health }: { health: ServiceNode["health"] }) {
  switch (health) {
    case "healthy":
      return (
        <path
          d="M 11 -14 L 13 -12 L 17 -16"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      );
    case "degraded":
      return (
        <g pointerEvents="none">
          <line x1="14" y1="-17" x2="14" y2="-13.5" stroke="#050D10" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="14" cy="-11.5" r="0.9" fill="#050D10" />
        </g>
      );
    case "failing":
      return (
        <path
          d="M 11.5 -16.5 L 16.5 -11.5 M 16.5 -16.5 L 11.5 -11.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.8"
          strokeLinecap="round"
          pointerEvents="none"
        />
      );
    default:
      return (
        <text
          x="14"
          y="-11.5"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="8"
          fontWeight="bold"
          pointerEvents="none"
        >
          ?
        </text>
      );
  }
}

export function ServiceTopologyGraph({
  graph,
  onSelectService,
}: ServiceTopologyGraphProps) {
  const navigate = useNavigate();
  const [selectedNode, setSelectedNode] = useState<ServiceNode | null>(null);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const svgId = useId();
  const titleId = `${svgId}-title`;
  const descId = `${svgId}-desc`;
  const arrowId = `${svgId.replace(/[^a-zA-Z0-9_-]/g, "")}-arrowhead`;
  const viewport = useSvgViewport({
    baseWidth: TOPOLOGY_BASE_WIDTH,
    baseHeight: TOPOLOGY_BASE_HEIGHT,
  });

  // Compute 2D node coordinates in a clean radial/layered layout
  const layoutNodes = useMemo(() => {
    const nodes = graph.nodes;
    if (nodes.length === 0) return [];

    const centerX = 350;
    const centerY = 220;
    const radius = Math.min(220, Math.max(120, nodes.length * 28));

    return nodes.map((node, idx) => {
      const angle = (idx / nodes.length) * 2 * Math.PI - Math.PI / 2;
      const x = centerX + radius * Math.cos(angle);
      const y = centerY + radius * Math.sin(angle);
      return {
        ...node,
        x,
        y,
      };
    });
  }, [graph.nodes]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, typeof layoutNodes[0]>();
    for (const n of layoutNodes) {
      map.set(n.id, n);
    }
    return map;
  }, [layoutNodes]);

  const visibleNodes = useMemo(
    () =>
      layoutNodes.filter((node) =>
        isPointInViewport(node.x, node.y, viewport.bounds, TOPOLOGY_CULL_MARGIN)
      ),
    [layoutNodes, viewport.bounds]
  );

  const { focusedIndex, setNodeRef, getNodeA11yProps } = useSvgGraphKeyboard(visibleNodes.length);

  const visibleEdges = useMemo(
    () =>
      graph.edges.flatMap((edge, idx) => {
        const src = nodeMap.get(edge.source);
        const tgt = nodeMap.get(edge.target);
        if (!src || !tgt) return [];
        if (
          !isEdgeInViewport(
            src.x,
            src.y,
            tgt.x,
            tgt.y,
            viewport.bounds,
            TOPOLOGY_CULL_MARGIN
          )
        ) {
          return [];
        }
        return [{ edge, src, tgt, idx }];
      }),
    [graph.edges, nodeMap, viewport.bounds]
  );

  const handleNodeClick = (node: ServiceNode) => {
    setSelectedNode(node);
    if (onSelectService) onSelectService(node);
  };

  const activeNode = selectedNode || (layoutNodes.length > 0 ? layoutNodes[0] : null);

  const inboundEdges = activeNode
    ? graph.edges.filter((e) => e.target === activeNode.id || e.target === activeNode.name)
    : [];
  const outboundEdges = activeNode
    ? graph.edges.filter((e) => e.source === activeNode.id || e.source === activeNode.name)
    : [];

  const getHealthColor = (health: ServiceNode["health"]) => {
    switch (health) {
      case "healthy":
        return "#10b981"; // emerald
      case "degraded":
        return "#f59e0b"; // amber
      case "failing":
        return "#ef4444"; // red
      default:
        return "#3b82f6"; // blue
    }
  };

  const healthCounts = useMemo(() => {
    const counts = { healthy: 0, degraded: 0, failing: 0 };
    for (const node of graph.nodes) {
      if (node.health === "healthy") counts.healthy++;
      else if (node.health === "degraded") counts.degraded++;
      else if (node.health === "failing") counts.failing++;
    }
    return counts;
  }, [graph.nodes]);

  return (
    <div className="flex flex-col lg:flex-row gap-4 h-full">
      {/* SVG Canvas / Accessible List */}
      <div className="flex-1 bg-card border border-border rounded-xl p-4 flex flex-col relative min-h-[420px] overflow-hidden shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-3 z-10">
          <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
            <Badge variant="outline" className="text-[10px] font-mono gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              {graph.nodes.length} services
            </Badge>
            <Badge variant="outline" className="text-[10px] font-mono">
              {graph.edges.length} dependencies
            </Badge>
          </div>

          <ViewModeToggle
            value={viewMode}
            onChange={setViewMode}
            options={GRAPH_LIST_OPTIONS}
            ariaLabel="Service topology view mode"
          />
        </div>

        {viewMode === "list" ? (
          <div className="flex-1 overflow-auto">
            {layoutNodes.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-6 text-xs text-muted-foreground">
                No services in topology.
              </div>
            ) : (
              <ul aria-label="Service topology list" className="space-y-2">
                {layoutNodes.map((node) => {
                  const isSelected = activeNode?.id === node.id;
                  const healthColor = getHealthColor(node.health);
                  const callers = graph.edges.filter((e) => e.target === node.id || e.target === node.name);
                  const callees = graph.edges.filter((e) => e.source === node.id || e.source === node.name);
                  return (
                    <li key={node.id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleNodeClick(node)}
                        className={`w-full text-left p-3 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isSelected
                            ? "border-primary bg-primary/10"
                            : "border-border bg-background/50 hover:bg-muted/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            {node.name}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono capitalize"
                            style={{ color: healthColor, borderColor: healthColor }}
                          >
                            <HealthStatusIcon health={node.health} />
                            {node.health}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-mono text-muted-foreground">
                          <span>{node.request_rate} req/s</span>
                          <span>p95 {node.p95_latency_ms}ms</span>
                          <span>{node.error_rate}% errors</span>
                          <span>
                            {callers.length} inbound • {callees.length} outbound
                          </span>
                        </div>
                        {callees.length > 0 && (
                          <div className="mt-1 text-[10px] font-mono text-muted-foreground">
                            Calls: {callees.map((e) => `${e.target} (${e.call_rate} req/s)`).join(", ")}
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center relative">
            <svg
              role="group"
              aria-labelledby={titleId}
              aria-describedby={descId}
              className={`w-full h-full max-w-[700px] max-h-[440px] select-none touch-none ${
                viewport.isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
              viewBox={viewport.viewBox}
              {...viewport.svgHandlers}
            >
              <title id={titleId}>Service Dependency Topology Graph</title>
              <desc id={descId}>
                Interactive topology showing {graph.nodes.length} services ({healthCounts.healthy} healthy, {healthCounts.degraded} degraded, {healthCounts.failing} failing) and {graph.edges.length} directed dependencies. Use Tab to enter the graph, arrow keys to move between services, and Enter or Space to select a service.
              </desc>
              <defs>
                <marker
                  id={arrowId}
                  markerWidth="8"
                  markerHeight="6"
                  refX="18"
                  refY="3"
                  orient="auto"
                >
                  <polygon points="0 0, 8 3, 0 6" fill="var(--graph-edge)" />
                </marker>
              </defs>

              {/* Directed Edges */}
              {visibleEdges.map(({ edge, src, tgt, idx }) => {
                const isHighlighted =
                  activeNode &&
                  (src.id === activeNode.id || tgt.id === activeNode.id);

                return (
                  <g key={idx}>
                    <line
                      x1={src.x}
                      y1={src.y}
                      x2={tgt.x}
                      y2={tgt.y}
                      stroke={isHighlighted ? "var(--topology-edge-active)" : "var(--graph-edge)"}
                      strokeWidth={isHighlighted ? 2.5 : Math.max(1.5, Math.min(3, edge.call_rate / 20))}
                      strokeDasharray={edge.error_rate > 5 ? "4 3" : undefined}
                      markerEnd={`url(#${arrowId})`}
                      className="transition-colors duration-300"
                    />
                  </g>
                );
              })}

              {/* Nodes */}
              {visibleNodes.map((node, idx) => {
                const isSelected = activeNode?.id === node.id;
                const isFocused = focusedIndex === idx;
                const healthColor = getHealthColor(node.health);
                const nodeLabel = `${node.name}, status ${node.health}, ${node.request_rate} requests per second, p95 latency ${node.p95_latency_ms}ms, error rate ${node.error_rate}%`;

                return (
                  <g
                    key={node.id}
                    ref={setNodeRef(idx)}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => handleNodeClick(node)}
                    className="cursor-pointer group focus:outline-none"
                    {...getNodeA11yProps(idx, {
                      label: nodeLabel,
                      pressed: isSelected,
                      onSelect: () => handleNodeClick(node),
                    })}
                  >
                    <title>{nodeLabel}</title>

                    {/* High-contrast keyboard focus ring (WCAG 2.4.7) */}
                    {isFocused && (
                      <circle
                        r="28"
                        fill="none"
                        stroke="var(--graph-focus-ring)"
                        strokeWidth="3"
                        data-focus-ring="true"
                      />
                    )}

                    {/* Static selection ring */}
                    {isSelected && !isFocused && (
                      <circle
                        r="28"
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth="2"
                        strokeOpacity="0.65"
                      />
                    )}

                    {/* Node Circle */}
                    <circle
                      r="22"
                      fill="var(--topology-node-fill)"
                      stroke={isSelected ? "var(--topology-edge-active)" : healthColor}
                      strokeWidth={isSelected ? 3 : 2}
                      className="transition-all group-hover:scale-110 duration-200"
                    />

                    {/* Non-color Health Status Badge + Icon */}
                    <circle cx="14" cy="-14" r="6.5" fill={healthColor} stroke="var(--card)" strokeWidth="1.5" />
                    <SvgHealthGlyph health={node.health} />

                    {/* Service Icon Text */}
                    <text
                      textAnchor="middle"
                      dy="4"
                      fill="var(--topology-node-text)"
                      fontSize="10"
                      fontFamily="monospace"
                      fontWeight="bold"
                      pointerEvents="none"
                    >
                      {node.name.substring(0, 3).toUpperCase()}
                    </text>

                    {/* Service Label under node */}
                    <text
                      textAnchor="middle"
                      dy="36"
                      fill="var(--topology-label)"
                      fontSize="11"
                      fontFamily="sans-serif"
                      fontWeight="500"
                      className="group-hover:fill-foreground transition-colors"
                    >
                      {node.name}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Bottom-Right Floating Viewport Control Bar */}
            <div
              className="absolute bottom-3 right-3 z-10 inline-flex items-center bg-card/95 border border-border rounded-lg p-1 gap-1 shadow-sm"
              role="toolbar"
              aria-label="Topology viewport controls"
            >
              <button
                type="button"
                onClick={viewport.zoomIn}
                disabled={!viewport.canZoomIn}
                aria-label="Zoom in"
                title="Zoom in"
                className="h-7 w-7 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={viewport.zoomOut}
                disabled={!viewport.canZoomOut}
                aria-label="Zoom out"
                title="Zoom out"
                className="h-7 w-7 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={viewport.resetView}
                aria-label="Reset view"
                title="Reset view"
                className="h-7 w-7 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <Focus className="h-3.5 w-3.5" />
              </button>
              <div className="h-4 w-px bg-border mx-0.5" />
              <span
                className="px-1.5 text-[11px] font-mono text-muted-foreground tabular-nums"
                data-testid="topology-zoom-indicator"
              >
                {viewport.zoomPercent}%
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Service Details Card (Right Sidebar) */}
      <div className="w-full lg:w-80 flex flex-col gap-3">
        {activeNode ? (
          <Card className="bg-card border-border shadow-sm flex-1 flex flex-col">
            <CardContent className="p-4 space-y-4 flex-1 flex flex-col">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold font-mono">{activeNode.name}</h2>
                    <Badge
                      variant="outline"
                      className="text-[10px] capitalize font-mono gap-1"
                      style={{
                        color: getHealthColor(activeNode.health),
                        borderColor: getHealthColor(activeNode.health),
                      }}
                    >
                      <HealthStatusIcon health={activeNode.health} />
                      {activeNode.health}
                    </Badge>
                  </div>
                  {activeNode.version && (
                    <span className="text-[10px] font-mono text-muted-foreground">
                      v{activeNode.version}
                    </span>
                  )}
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-muted/40 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                    Throughput
                  </span>
                  <span className="text-base font-bold font-mono text-foreground">
                    {activeNode.request_rate} <span className="text-[10px] text-muted-foreground font-normal">req/s</span>
                  </span>
                </div>

                <div className="bg-muted/40 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                    P95 Latency
                  </span>
                  <span className="text-base font-bold font-mono text-status-success">
                    {activeNode.p95_latency_ms} <span className="text-[10px] text-muted-foreground font-normal">ms</span>
                  </span>
                </div>

                <div className="bg-muted/40 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                    Error Rate
                  </span>
                  <span
                    className={`text-base font-bold font-mono ${
                      activeNode.error_rate > 5 ? "text-status-error" : "text-foreground"
                    }`}
                  >
                    {activeNode.error_rate}%
                  </span>
                </div>

                <div className="bg-muted/40 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                    Total Events
                  </span>
                  <span className="text-base font-bold font-mono text-foreground">
                    {activeNode.event_count >= 1000 ? `${(activeNode.event_count / 1000).toFixed(1)}k` : activeNode.event_count}
                  </span>
                </div>
              </div>

              {/* Inbound & Outbound Connections */}
              <div className="space-y-3 pt-2 border-t border-border/60 flex-1">
                {inboundEdges.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                      Inbound Callers ({inboundEdges.length})
                    </span>
                    <div className="space-y-1">
                      {inboundEdges.map((e, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs font-mono bg-card p-1.5 rounded border border-border/50">
                          <span className="text-primary truncate max-w-[120px]">{e.source}</span>
                          <span className="text-[10px] text-muted-foreground">{e.call_rate} req/s</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {outboundEdges.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                      Downstream Calls ({outboundEdges.length})
                    </span>
                    <div className="space-y-1">
                      {outboundEdges.map((e, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs font-mono bg-card p-1.5 rounded border border-border/50">
                          <span className="text-status-accent truncate max-w-[120px]">{e.target}</span>
                          <span className="text-[10px] text-muted-foreground">{e.p95_latency_ms}ms</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-2 border-t border-border/60 space-y-2">
                <Button
                  size="sm"
                  onClick={() => navigate(buildServiceExploreHref(activeNode.name))}
                  className="w-full text-xs gap-1.5"
                >
                  <Search className="h-3.5 w-3.5" />
                  Query Service in Explore
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(`/traces?service=${encodeURIComponent(activeNode.name)}`)}
                  className="w-full text-xs gap-1.5"
                >
                  <Activity className="h-3.5 w-3.5" />
                  View Service Traces
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-xs text-muted-foreground text-center border border-border rounded-xl">
            Select a service node in the graph to inspect metrics and dependency paths.
          </div>
        )}
      </div>
    </div>
  );
}
