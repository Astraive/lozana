import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { BrainCircuit, Focus, ZoomIn, ZoomOut } from "lucide-react";
import {
  isEdgeInViewport,
  isPointInViewport,
  useSvgViewport,
} from "@/lib/svg-viewport";
import type { IncidentGraph, IncidentGraphNode } from "@/types/cortex";

const INCIDENT_BASE_WIDTH = 680;
const INCIDENT_BASE_HEIGHT = 280;
const INCIDENT_CULL_MARGIN = 80;

interface IncidentGraphViewerProps {
  graph: IncidentGraph;
  onSelectNode?: (node: IncidentGraphNode) => void;
}

export function IncidentGraphViewer({ graph, onSelectNode }: IncidentGraphViewerProps) {
  const [selectedNode, setSelectedNode] = useState<IncidentGraphNode | null>(null);
  const viewport = useSvgViewport({
    baseWidth: INCIDENT_BASE_WIDTH,
    baseHeight: INCIDENT_BASE_HEIGHT,
  });

  const nodes = useMemo(() => graph.nodes || [], [graph.nodes]);
  const edges = useMemo(() => graph.edges || [], [graph.edges]);

  // Compute layered DAG positions
  const layoutNodes = useMemo(
    () =>
      nodes.map((node, idx) => {
        const total = nodes.length;
        const x = 80 + (idx * 520) / Math.max(1, total - 1);
        const y = 140 + (idx % 2 === 0 ? -40 : 40);
        return {
          ...node,
          x,
          y,
        };
      }),
    [nodes]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, (typeof layoutNodes)[0]>();
    for (const n of layoutNodes) {
      map.set(n.id, n);
    }
    return map;
  }, [layoutNodes]);

  const visibleNodes = useMemo(
    () =>
      layoutNodes.filter((node) =>
        isPointInViewport(node.x, node.y, viewport.bounds, INCIDENT_CULL_MARGIN)
      ),
    [layoutNodes, viewport.bounds]
  );

  const visibleEdges = useMemo(
    () =>
      edges.flatMap((edge, idx) => {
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
            INCIDENT_CULL_MARGIN
          )
        ) {
          return [];
        }
        return [{ edge, src, tgt, idx }];
      }),
    [edges, nodeMap, viewport.bounds]
  );

  const handleNodeClick = (node: IncidentGraphNode) => {
    setSelectedNode(node);
    if (onSelectNode) onSelectNode(node);
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-purple-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Causal Chain DAG
          </h3>
        </div>
        <Badge variant="outline" className="text-[10px] font-mono">
          {nodes.length} causal steps • {edges.length} relations
        </Badge>
      </div>

      <div className="h-72 w-full bg-black/20 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
        {nodes.length === 0 ? (
          <div className="text-xs text-muted-foreground">No causal DAG available.</div>
        ) : (
          <>
            <svg
              data-testid="incident-graph-svg"
              className={`w-full h-full select-none touch-none ${
                viewport.isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
              viewBox={viewport.viewBox}
              {...viewport.svgHandlers}
            >
              <defs>
                <marker
                  id="causal-arrow"
                  markerWidth="8"
                  markerHeight="6"
                  refX="18"
                  refY="3"
                  orient="auto"
                >
                  <polygon points="0 0, 8 3, 0 6" fill="#a855f7" />
                </marker>
              </defs>

              {/* Causal Edges */}
              {visibleEdges.map(({ edge, src, tgt, idx }) => (
                <g key={idx}>
                  <path
                    d={`M ${src.x} ${src.y} C ${(src.x + tgt.x) / 2} ${src.y}, ${(src.x + tgt.x) / 2} ${tgt.y}, ${tgt.x} ${tgt.y}`}
                    fill="none"
                    stroke="#a855f7"
                    strokeWidth="2"
                    strokeDasharray="4 2"
                    markerEnd="url(#causal-arrow)"
                    className="opacity-80"
                  />
                  {/* Relation Label */}
                  <text
                    x={(src.x + tgt.x) / 2}
                    y={(src.y + tgt.y) / 2 - 8}
                    textAnchor="middle"
                    fill="#c084fc"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {edge.relation} ({Math.round(edge.confidence * 100)}%)
                  </text>
                </g>
              ))}

              {/* Nodes */}
              {visibleNodes.map((node) => {
                const isSelected = selectedNode?.id === node.id;
                const isCulprit = Boolean(node.is_culprit);

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => handleNodeClick(node)}
                    className="cursor-pointer group"
                  >
                    {/* Static Culprit Ring */}
                    {isCulprit && (
                      <rect
                        x="-70"
                        y="-27"
                        width="140"
                        height="54"
                        rx="11"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="1.5"
                        strokeOpacity="0.6"
                      />
                    )}

                    {/* Static Selection Ring */}
                    {isSelected && !isCulprit && (
                      <rect
                        x="-70"
                        y="-27"
                        width="140"
                        height="54"
                        rx="11"
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth="1.5"
                        strokeOpacity="0.6"
                      />
                    )}

                    {/* Node Body */}
                    <rect
                      x="-65"
                      y="-22"
                      width="130"
                      height="44"
                      rx="8"
                      fill="#0f172a"
                      stroke={isCulprit ? "#ef4444" : isSelected ? "#3b82f6" : "#475569"}
                      strokeWidth={isCulprit || isSelected ? 2.5 : 1.5}
                      className="transition-colors group-hover:stroke-purple-400"
                    />

                    {/* Static Culprit Status Dot */}
                    {isCulprit && <circle cx="55" cy="-12" r="3.5" fill="#ef4444" />}

                    {/* Icon & Label */}
                    <text
                      x="0"
                      y="-5"
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="10"
                      fontFamily="sans-serif"
                      fontWeight="bold"
                    >
                      {node.service}
                    </text>

                    <text
                      x="0"
                      y="10"
                      textAnchor="middle"
                      fill="#94a3b8"
                      fontSize="9"
                      fontFamily="monospace"
                    >
                      {node.label.length > 18 ? `${node.label.substring(0, 16)}…` : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Bottom-Right Floating Viewport Control Bar */}
            <div
              className="absolute bottom-2.5 right-2.5 z-10 inline-flex items-center bg-card/95 border border-border rounded-lg p-1 gap-1 shadow-sm"
              role="toolbar"
              aria-label="Incident graph viewport controls"
            >
              <button
                type="button"
                onClick={viewport.zoomIn}
                disabled={!viewport.canZoomIn}
                aria-label="Zoom in"
                title="Zoom in"
                className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={viewport.zoomOut}
                disabled={!viewport.canZoomOut}
                aria-label="Zoom out"
                title="Zoom out"
                className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={viewport.resetView}
                aria-label="Reset view"
                title="Reset view"
                className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <Focus className="h-3.5 w-3.5" />
              </button>
              <div className="h-3.5 w-px bg-border mx-0.5" />
              <span
                className="px-1.5 text-[10px] font-mono text-muted-foreground tabular-nums"
                data-testid="incident-zoom-indicator"
              >
                {viewport.zoomPercent}%
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
