import {
  useId,
  useState,
  useMemo,
  useRef,
  useCallback,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  HelpCircle,
  Search,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  buildServiceExploreHref,
  buildServiceTracesHref,
} from "@/lib/lql/explore-links";
import { useSvgGraphKeyboard } from "@/lib/use-svg-graph-keyboard";
import { ViewModeToggle } from "@/components/charts/ChartDataTable";
import type { ServiceGraph, ServiceNode } from "@/types/cortex";

const VIEWBOX_WIDTH = 800;
const VIEWBOX_HEIGHT = 520;
const CENTER_X = VIEWBOX_WIDTH / 2;
const CENTER_Y = VIEWBOX_HEIGHT / 2;
const NODE_HEIGHT = 38;
const MIN_SCALE = 0.4;
const MAX_SCALE = 2.5;

interface ServiceTopologyGraphProps {
  graph: ServiceGraph;
  rootService?: string;
  selectedNodeId?: string;
  search?: string;
  onSelectService?: (service: ServiceNode | null) => void;
  onRerootService?: (serviceName: string) => void;
}

interface LayoutNode extends ServiceNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

function getNodeWidth(name: string): number {
  return Math.max(120, Math.min(240, Math.round(name.length * 7.8 + 44)));
}

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

/** Clip a line segment from center of rect A to center of rect B to their borders. */
function clipEdgeToRects(
  src: LayoutNode,
  tgt: LayoutNode,
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  if (dx === 0 && dy === 0) {
    return { x1: src.x, y1: src.y, x2: tgt.x, y2: tgt.y };
  }

  const clipOffset = (node: LayoutNode, vx: number, vy: number, pad: number) => {
    const hw = node.width / 2 + pad;
    const hh = node.height / 2 + pad;
    const tx = vx !== 0 ? hw / Math.abs(vx) : Number.POSITIVE_INFINITY;
    const ty = vy !== 0 ? hh / Math.abs(vy) : Number.POSITIVE_INFINITY;
    const t = Math.min(tx, ty);
    return { ox: vx * t, oy: vy * t };
  };

  const start = clipOffset(src, dx, dy, 4);
  const end = clipOffset(tgt, -dx, -dy, 8);
  return {
    x1: src.x + start.ox,
    y1: src.y + start.oy,
    x2: tgt.x + end.ox,
    y2: tgt.y + end.oy,
  };
}

function renderHighlightedName(name: string, query: string) {
  if (!query) return name;
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const idx = lowerName.indexOf(lowerQuery);
  if (idx < 0) return name;

  const before = name.slice(0, idx);
  const match = name.slice(idx, idx + query.length);
  const after = name.slice(idx + query.length);

  return (
    <>
      {before}
      <tspan fill="#FDE68A" fontWeight="700">
        {match}
      </tspan>
      {after}
    </>
  );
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

export function ServiceTopologyGraph({
  graph,
  rootService,
  selectedNodeId,
  search = "",
  onSelectService,
  onRerootService,
}: ServiceTopologyGraphProps) {
  const navigate = useNavigate();
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const svgId = useId();
  const titleId = `${svgId}-title`;
  const descId = `${svgId}-desc`;
  const arrowMutedId = `${svgId.replace(/[^a-zA-Z0-9_-]/g, "")}-arrowhead-muted`;
  const arrowActiveId = `${svgId.replace(/[^a-zA-Z0-9_-]/g, "")}-arrowhead-active`;

  const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);
  const nodeRefs = useRef<Map<string, SVGGElement | null>>(new Map());

  const searchQuery = search.trim();

  // Place root service at center when present and arrange neighbors radially around it.
  const layoutNodes: LayoutNode[] = useMemo(() => {
    const nodes = graph.nodes;
    if (nodes.length === 0) return [];

    if (nodes.length === 1) {
      const only = nodes[0];
      return [
        {
          ...only,
          x: CENTER_X,
          y: CENTER_Y,
          width: getNodeWidth(only.name),
          height: NODE_HEIGHT,
        },
      ];
    }

    const rootIndex = rootService
      ? nodes.findIndex((n) => n.name === rootService || n.id === rootService)
      : -1;

    if (rootIndex >= 0) {
      const rootNode = nodes[rootIndex];
      const others = nodes.filter((_, idx) => idx !== rootIndex);
      const radiusX = Math.min(255, Math.max(190, others.length * 38));
      const radiusY = Math.min(185, Math.max(145, others.length * 28));

      const positioned: LayoutNode[] = [
        {
          ...rootNode,
          x: CENTER_X,
          y: CENTER_Y,
          width: getNodeWidth(rootNode.name),
          height: NODE_HEIGHT,
        },
      ];

      others.forEach((node, idx) => {
        const angle = (idx / others.length) * 2 * Math.PI - Math.PI / 2;
        positioned.push({
          ...node,
          x: CENTER_X + radiusX * Math.cos(angle),
          y: CENTER_Y + radiusY * Math.sin(angle),
          width: getNodeWidth(node.name),
          height: NODE_HEIGHT,
        });
      });

      return positioned;
    }

    const radiusX = Math.min(250, Math.max(150, nodes.length * 36));
    const radiusY = Math.min(180, Math.max(125, nodes.length * 26));

    return nodes.map((node, idx) => {
      const angle = (idx / nodes.length) * 2 * Math.PI - Math.PI / 2;
      return {
        ...node,
        x: CENTER_X + radiusX * Math.cos(angle),
        y: CENTER_Y + radiusY * Math.sin(angle),
        width: getNodeWidth(node.name),
        height: NODE_HEIGHT,
      };
    });
  }, [graph.nodes, rootService]);

  const { focusedIndex, setNodeRef, getNodeA11yProps } = useSvgGraphKeyboard(layoutNodes.length);

  const nodeLookup = useMemo(() => {
    const byId = new Map<string, LayoutNode>();
    const byName = new Map<string, LayoutNode>();
    for (const node of layoutNodes) {
      byId.set(node.id, node);
      byName.set(node.name, node);
    }
    return {
      get: (key: string) => byId.get(key) ?? byName.get(key),
    };
  }, [layoutNodes]);

  const isControlled = selectedNodeId !== undefined;
  const effectiveSelectedKey = isControlled ? selectedNodeId : internalSelectedId;

  const activeNode: LayoutNode | null = useMemo(() => {
    if (effectiveSelectedKey) {
      const matched = nodeLookup.get(effectiveSelectedKey);
      if (matched) return matched;
    }
    if (rootService) {
      const rootMatch = nodeLookup.get(rootService);
      if (rootMatch) return rootMatch;
    }
    return layoutNodes.length > 0 ? layoutNodes[0] : null;
  }, [effectiveSelectedKey, layoutNodes, nodeLookup, rootService]);

  const matchingNodeIds = useMemo(() => {
    const queryLower = search.trim().toLowerCase();
    if (!queryLower) return null;
    return new Set(
      layoutNodes
        .filter((node) => node.name.toLowerCase().includes(queryLower))
        .map((node) => node.id),
    );
  }, [layoutNodes, search]);

  const handleNodeSelect = useCallback(
    (node: ServiceNode) => {
      if (!isControlled) {
        setInternalSelectedId(node.id);
      }
      onSelectService?.(node);
    },
    [isControlled, onSelectService],
  );

  const handleNodeEscape = useCallback(
    (event: KeyboardEvent<SVGGElement>, baseOnKeyDown: (e: KeyboardEvent<SVGGElement>) => void) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!isControlled) {
          setInternalSelectedId(null);
        }
        onSelectService?.(null);
        event.currentTarget.blur();
        return;
      }
      baseOnKeyDown(event);
    },
    [isControlled, onSelectService],
  );

  const handleZoomIn = () => setScale((prev) => clampScale(Number((prev * 1.2).toFixed(2))));
  const handleZoomOut = () => setScale((prev) => clampScale(Number((prev / 1.2).toFixed(2))));
  const handleResetView = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  const handleFitView = () => {
    if (layoutNodes.length === 0) {
      handleResetView();
      return;
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const node of layoutNodes) {
      minX = Math.min(minX, node.x - node.width / 2);
      maxX = Math.max(maxX, node.x + node.width / 2);
      minY = Math.min(minY, node.y - node.height / 2);
      maxY = Math.max(maxY, node.y + node.height / 2);
    }

    const pad = 48;
    const bboxWidth = Math.max(120, maxX - minX + pad * 2);
    const bboxHeight = Math.max(80, maxY - minY + pad * 2);
    const fitScale = clampScale(
      Math.min(VIEWBOX_WIDTH / bboxWidth, VIEWBOX_HEIGHT / bboxHeight),
    );
    const bboxCenterX = (minX + maxX) / 2;
    const bboxCenterY = (minY + maxY) / 2;

    setScale(Number(fitScale.toFixed(2)));
    setPan({
      x: CENTER_X - bboxCenterX * fitScale,
      y: CENTER_Y - bboxCenterY * fitScale,
    });
  };

  const handleWheel = (event: WheelEvent<SVGSVGElement>) => {
    if (event.deltaY === 0) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    setScale((prev) => clampScale(Number((prev * factor).toFixed(2))));
  };

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if ((event.target as Element).closest("[data-node-id]")) return;
    setIsPanning(true);
    panStartRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!isPanning || !panStartRef.current) return;
    const dx = event.clientX - panStartRef.current.clientX;
    const dy = event.clientY - panStartRef.current.clientY;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handlePointerEnd = () => {
    setIsPanning(false);
    panStartRef.current = null;
  };

  const handleNeighborClick = (neighborName: string) => {
    const existing = nodeLookup.get(neighborName);
    if (existing) {
      handleNodeSelect(existing);
      nodeRefs.current.get(existing.id)?.focus();
      return;
    }
    onRerootService?.(neighborName);
  };

  const inboundEdges = activeNode
    ? graph.edges.filter((e) => e.target === activeNode.id || e.target === activeNode.name)
    : [];
  const outboundEdges = activeNode
    ? graph.edges.filter((e) => e.source === activeNode.id || e.source === activeNode.name)
    : [];

  const getHealthColor = (health: ServiceNode["health"]) => {
    switch (health) {
      case "healthy":
        return "#10b981";
      case "degraded":
        return "#f59e0b";
      case "failing":
        return "#ef4444";
      default:
        return "#3b82f6";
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

  // Transform keeps zoom centered around the SVG viewport center when pan is (0, 0).
  const groupTransform = `translate(${pan.x + CENTER_X * (1 - scale)}, ${pan.y + CENTER_Y * (1 - scale)}) scale(${scale})`;

  return (
    <div className="flex flex-col lg:flex-row gap-4 h-full">
      {/* SVG Canvas / Accessible List */}
      <div
        className="flex-1 bg-card border border-border rounded-xl relative min-h-[460px] overflow-hidden shadow-sm flex flex-col"
        style={
          viewMode === "graph"
            ? {
                backgroundImage:
                  "radial-gradient(rgba(148, 163, 184, 0.14) 1.25px, transparent 1.25px)",
                backgroundSize: "20px 20px",
              }
            : undefined
        }
      >
        {/* Top Overlay Bar: Summary Badges + Graph/List View Mode Toggle */}
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-1 z-10">
          <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
            <Badge variant="outline" className="text-[11px] font-mono gap-1.5 bg-card/90 backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              {graph.nodes.length} services
            </Badge>
            <Badge variant="outline" className="text-[11px] font-mono bg-card/90 backdrop-blur-sm">
              {graph.edges.length} dependencies
            </Badge>
            {matchingNodeIds && (
              <Badge
                variant="outline"
                className="text-[11px] font-mono bg-primary/15 text-foreground border-primary/40 backdrop-blur-sm"
              >
                {matchingNodeIds.size} {matchingNodeIds.size === 1 ? "match" : "matches"}
              </Badge>
            )}
          </div>

          <ViewModeToggle
            value={viewMode}
            onChange={setViewMode}
            options={GRAPH_LIST_OPTIONS}
            ariaLabel="Service topology view mode"
          />
        </div>

        {viewMode === "list" ? (
          <div className="flex-1 overflow-auto p-3.5 pt-2">
            {layoutNodes.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-6 text-xs text-muted-foreground">
                No services in topology.
              </div>
            ) : (
              <ul aria-label="Service topology list" className="space-y-2">
                {layoutNodes.map((node) => {
                  const isSelected = activeNode?.id === node.id;
                  const healthColor = getHealthColor(node.health);
                  const callers = graph.edges.filter(
                    (e) => e.target === node.id || e.target === node.name,
                  );
                  const callees = graph.edges.filter(
                    (e) => e.source === node.id || e.source === node.name,
                  );
                  return (
                    <li key={node.id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleNodeSelect(node)}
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
          <>
            <svg
              role="group"
              aria-labelledby={titleId}
              aria-describedby={descId}
              className={`w-full h-full flex-1 min-h-[420px] select-none ${
                isPanning ? "cursor-grabbing" : "cursor-grab"
              }`}
              viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            >
              <title id={titleId}>Service Dependency Topology Graph</title>
              <desc id={descId}>
                Interactive topology showing {graph.nodes.length} services ({healthCounts.healthy} healthy, {healthCounts.degraded} degraded, {healthCounts.failing} failing) and {graph.edges.length} directed dependencies. Use Tab to enter the graph, arrow keys to move between services, and Enter or Space to select a service.
              </desc>
              <defs>
                <marker
                  id={arrowMutedId}
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <polygon points="0 0.5, 7 3.5, 0 6.5" fill="var(--graph-edge)" />
                </marker>
                <marker
                  id={arrowActiveId}
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <polygon points="0 0.5, 7 3.5, 0 6.5" fill="#7C3AED" />
                </marker>
              </defs>

              <g data-testid="topology-viewport" transform={groupTransform}>
                {/* Directed Edges */}
                {graph.edges.map((edge, idx) => {
                  const src = nodeLookup.get(edge.source);
                  const tgt = nodeLookup.get(edge.target);
                  if (!src || !tgt) return null;

                  const isConnectedToActive =
                    activeNode !== null &&
                    (src.id === activeNode.id || tgt.id === activeNode.id);

                  const edgeMatchesSearch =
                    matchingNodeIds === null ||
                    matchingNodeIds.has(src.id) ||
                    matchingNodeIds.has(tgt.id);

                  const isHighlighted =
                    (matchingNodeIds !== null && edgeMatchesSearch) ||
                    (matchingNodeIds === null && isConnectedToActive);

                  const edgeOpacity = matchingNodeIds !== null && !edgeMatchesSearch ? 0.2 : 1;
                  const clipped = clipEdgeToRects(src, tgt);

                  return (
                    <g key={`${edge.source}-${edge.target}-${idx}`} opacity={edgeOpacity}>
                      <line
                        x1={clipped.x1}
                        y1={clipped.y1}
                        x2={clipped.x2}
                        y2={clipped.y2}
                        stroke={isHighlighted ? "#7C3AED" : "var(--graph-edge)"}
                        strokeWidth={
                          isHighlighted
                            ? 2
                            : Math.max(1.3, Math.min(2.6, edge.call_rate / 25))
                        }
                        strokeDasharray={edge.error_rate > 5 ? "4 3" : undefined}
                        markerEnd={
                          isHighlighted
                            ? `url(#${arrowActiveId})`
                            : `url(#${arrowMutedId})`
                        }
                        className="transition-colors duration-200"
                      />
                    </g>
                  );
                })}

                {/* Nodes */}
                {layoutNodes.map((node, idx) => {
                  const isSelected = activeNode?.id === node.id;
                  const isFocused = focusedIndex === idx;
                  const isRoot = Boolean(
                    rootService && (node.name === rootService || node.id === rootService),
                  );
                  const isSearchMatch = matchingNodeIds !== null && matchingNodeIds.has(node.id);
                  const isDimmed = matchingNodeIds !== null && !isSearchMatch;
                  const healthColor = getHealthColor(node.health);
                  const nodeLabel = `${node.name}, status ${node.health}, ${node.request_rate} requests per second, p95 latency ${node.p95_latency_ms}ms, error rate ${node.error_rate}%`;
                  const a11yProps = getNodeA11yProps(idx, {
                    label: nodeLabel,
                    pressed: isSelected,
                    onSelect: () => handleNodeSelect(node),
                  });

                  const halfW = node.width / 2;
                  const halfH = node.height / 2;

                  return (
                    <g
                      key={node.id}
                      ref={(el) => {
                        setNodeRef(idx)(el);
                        nodeRefs.current.set(node.id, el);
                      }}
                      transform={`translate(${node.x}, ${node.y})`}
                      data-node-id={node.id}
                      data-node-name={node.name}
                      data-search-match={isSearchMatch ? "true" : "false"}
                      data-dimmed={isDimmed ? "true" : "false"}
                      opacity={isDimmed ? 0.32 : 1}
                      onClick={() => handleNodeSelect(node)}
                      className="cursor-pointer outline-none group"
                      {...a11yProps}
                      onKeyDown={(event) => handleNodeEscape(event, a11yProps.onKeyDown)}
                    >
                      <title>{nodeLabel}</title>

                      {/* Visible keyboard focus ring (WCAG 2.4.7) or selected electric purple halo */}
                      {(isFocused || isSelected) && (
                        <rect
                          x={-halfW - 5}
                          y={-halfH - 5}
                          width={node.width + 10}
                          height={node.height + 10}
                          rx={12}
                          fill="none"
                          stroke={isFocused ? "var(--graph-focus-ring)" : "#7C3AED"}
                          strokeWidth={isFocused ? 2.5 : 2}
                          strokeOpacity={isFocused ? 1 : 0.85}
                          data-focus-ring={isFocused ? "true" : undefined}
                        />
                      )}

                      {/* Node Pill Surface */}
                      <rect
                        x={-halfW}
                        y={-halfH}
                        width={node.width}
                        height={node.height}
                        rx={8}
                        fill={isSelected ? "#122127" : "#0B191E"}
                        stroke={
                          isSelected || isSearchMatch
                            ? healthColor
                            : isRoot
                            ? "#7C3AED"
                            : "#23363D"
                        }
                        strokeWidth={isSelected || isSearchMatch ? 2 : 1.25}
                      />

                      {/* Health Status Dot */}
                      <circle
                        cx={-halfW + 16}
                        cy={0}
                        r={isSelected ? 4.5 : 3.8}
                        fill={healthColor}
                      />

                      {/* Service Name Label */}
                      <text
                        x={-halfW + 28}
                        y={4}
                        fill={isSelected || isSearchMatch || isRoot ? "#F8FAFC" : "#CBD5E1"}
                        fontSize="12"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                        fontWeight={isSelected || isRoot ? "600" : "500"}
                        pointerEvents="none"
                      >
                        {renderHighlightedName(node.name, searchQuery)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Bottom-Right Floating Zoom Toolbar */}
            <div
              className="absolute bottom-3.5 right-3.5 z-10 flex items-center bg-card/95 border border-border rounded-lg p-1 gap-0.5 shadow-lg backdrop-blur-sm"
              role="toolbar"
              aria-label="Topology zoom controls"
            >
              <button
                type="button"
                onClick={handleZoomOut}
                aria-label="Zoom out"
                title="Zoom out"
                className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-primary/10 text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                −
              </button>
              <span
                data-testid="topology-zoom-level"
                className="px-2 text-[11px] font-mono text-foreground/90 min-w-[44px] text-center"
              >
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomIn}
                aria-label="Zoom in"
                title="Zoom in"
                className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-primary/10 text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                +
              </button>
              <div className="w-px h-4 bg-border mx-0.5" />
              <button
                type="button"
                onClick={handleFitView}
                title="Fit to view"
                className="px-2 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-primary/10 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={handleResetView}
                title="Reset view"
                className="px-2 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-primary/10 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Reset
              </button>
            </div>
          </>
        )}
      </div>

      {/* Service Details Card (Right Sidebar) */}
      <div className="w-full lg:w-80 flex flex-col gap-3">
        {activeNode ? (
          <Card className="bg-card border-border shadow-sm flex-1 flex flex-col">
            <CardContent className="p-4 space-y-4 flex-1 flex flex-col">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-border/60">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-bold font-mono truncate">{activeNode.name}</h3>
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
                    <span className="text-[11px] font-mono text-muted-foreground block mt-0.5">
                      v{activeNode.version}
                    </span>
                  )}
                </div>

                {onRerootService && activeNode.name !== rootService && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRerootService(activeNode.name)}
                    className="h-7 px-2 text-[11px] gap-1 shrink-0"
                    title={`Re-root topology on ${activeNode.name}`}
                  >
                    <Crosshair className="h-3 w-3" />
                    Re-root
                  </Button>
                )}
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-background/60 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] text-muted-foreground block">
                    Throughput
                  </span>
                  <span className="text-sm font-bold font-mono text-foreground">
                    {activeNode.request_rate}{" "}
                    <span className="text-[10px] text-muted-foreground font-normal">req/s</span>
                  </span>
                </div>

                <div className="bg-background/60 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] text-muted-foreground block">
                    P95 Latency
                  </span>
                  <span className="text-sm font-bold font-mono text-foreground">
                    {activeNode.p95_latency_ms}{" "}
                    <span className="text-[10px] text-muted-foreground font-normal">ms</span>
                  </span>
                </div>

                <div className="bg-background/60 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] text-muted-foreground block">
                    Error Rate
                  </span>
                  <span
                    className={`text-sm font-bold font-mono ${
                      activeNode.error_rate > 5
                        ? "text-amber-400"
                        : "text-foreground"
                    }`}
                  >
                    {activeNode.error_rate}%
                  </span>
                </div>

                <div className="bg-background/60 p-2.5 rounded-lg space-y-0.5 border border-border/60">
                  <span className="text-[10px] text-muted-foreground block">
                    Total Events
                  </span>
                  <span className="text-sm font-bold font-mono text-foreground">
                    {activeNode.event_count >= 1000
                      ? `${(activeNode.event_count / 1000).toFixed(1)}k`
                      : activeNode.event_count}
                  </span>
                </div>
              </div>

              {/* Inbound & Outbound Connections */}
              <div className="space-y-3 pt-1 flex-1">
                {inboundEdges.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                      Inbound Callers ({inboundEdges.length})
                    </span>
                    <div className="space-y-1.5">
                      {inboundEdges.map((e, idx) => (
                        <div key={`${e.source}-${idx}`} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleNeighborClick(e.source)}
                            className="flex-1 flex items-center justify-between text-xs font-mono bg-background/60 hover:border-primary/50 px-2.5 py-2 rounded-lg border border-border/60 text-left group transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="truncate">
                              <span className="text-foreground">{e.source}</span>
                              <span className="text-muted-foreground"> · {e.call_rate} req/s</span>
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                          </button>
                          {onRerootService && e.source !== rootService && (
                            <button
                              type="button"
                              onClick={() => onRerootService(e.source)}
                              aria-label={`Re-root topology on ${e.source}`}
                              title={`Re-root on ${e.source}`}
                              className="h-8 w-8 flex items-center justify-center rounded-lg border border-border/60 bg-background/60 text-muted-foreground hover:text-primary hover:border-primary/50 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Crosshair className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {outboundEdges.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                      Downstream Calls ({outboundEdges.length})
                    </span>
                    <div className="space-y-1.5">
                      {outboundEdges.map((e, idx) => (
                        <div key={`${e.target}-${idx}`} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleNeighborClick(e.target)}
                            className="flex-1 flex items-center justify-between text-xs font-mono bg-background/60 hover:border-primary/50 px-2.5 py-2 rounded-lg border border-border/60 text-left group transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="truncate">
                              <span className="text-foreground">{e.target}</span>
                              <span className="text-muted-foreground"> · {e.p95_latency_ms}ms</span>
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                          </button>
                          {onRerootService && e.target !== rootService && (
                            <button
                              type="button"
                              onClick={() => onRerootService(e.target)}
                              aria-label={`Re-root topology on ${e.target}`}
                              title={`Re-root on ${e.target}`}
                              className="h-8 w-8 flex items-center justify-center rounded-lg border border-border/60 bg-background/60 text-muted-foreground hover:text-primary hover:border-primary/50 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Crosshair className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-border/60 space-y-2">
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
                  onClick={() => navigate(buildServiceTracesHref(activeNode.name))}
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
