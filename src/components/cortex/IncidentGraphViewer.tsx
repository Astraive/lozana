import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertTriangle, BrainCircuit, RefreshCw } from "lucide-react";
import type { IncidentGraph, IncidentGraphNode } from "@/types/cortex";

interface IncidentGraphViewerProps {
  graph?: IncidentGraph | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectNode?: (node: IncidentGraphNode) => void;
}

const NODE_WIDTH = 144;
const NODE_HEIGHT = 44;

export function IncidentGraphViewer({
  graph,
  loading = false,
  error = null,
  onRetry,
  onSelectNode,
}: IncidentGraphViewerProps) {
  const [selectedNode, setSelectedNode] = useState<IncidentGraphNode | null>(null);

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];

  // Compute bounded, responsive DAG positions scaled to the number of nodes so
  // small 2-3 node graphs remain large and legible inside the right-column card.
  const total = nodes.length;
  const viewWidth = total <= 3 ? 460 : Math.min(760, 180 + total * 140);
  const viewHeight = 240;

  const layoutNodes = nodes.map((node, idx) => {
    if (total === 1) {
      return { ...node, x: viewWidth / 2, y: viewHeight / 2 };
    }
    const minX = NODE_WIDTH / 2 + 16;
    const maxX = viewWidth - NODE_WIDTH / 2 - 16;
    const x = minX + (idx * (maxX - minX)) / (total - 1);
    const y =
      total <= 3
        ? 46 + (idx * (viewHeight - 92)) / (total - 1)
        : viewHeight / 2 + (idx % 2 === 0 ? -52 : 52);
    return {
      ...node,
      x,
      y,
    };
  });

  const nodeMap = new Map<string, (typeof layoutNodes)[number]>();
  for (const n of layoutNodes) {
    nodeMap.set(n.id, n);
  }

  const handleNodeClick = (node: IncidentGraphNode) => {
    setSelectedNode(node);
    if (onSelectNode) onSelectNode(node);
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-purple-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Causal Chain DAG
          </h3>
        </div>
        <Badge variant="outline" className="text-[10px] font-mono">
          {error ? "Unavailable" : `${nodes.length} nodes · ${edges.length} edges`}
        </Badge>
      </div>

      <div className="h-72 w-full bg-black/30 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin text-purple-400" />
            <span>Loading causal graph…</span>
          </div>
        ) : error ? (
          <div
            className="flex flex-col items-center justify-center gap-2.5 px-6 text-center"
            role="status"
          >
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-foreground">
                Causal graph unavailable
              </p>
              <p className="text-[11px] text-muted-foreground max-w-xs">
                {error}
              </p>
            </div>
            {onRetry && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="h-7 text-xs gap-1.5"
              >
                <RefreshCw className="h-3 w-3" />
                Retry Graph
              </Button>
            )}
          </div>
        ) : nodes.length === 0 ? (
          <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground text-center px-4">
            <span>No causal DAG available for this incident.</span>
            {onRetry && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="h-7 text-xs gap-1.5"
              >
                <RefreshCw className="h-3 w-3" />
                Retry Graph
              </Button>
            )}
          </div>
        ) : (
          <svg
            aria-label="Causal Chain DAG"
            role="img"
            className="w-full h-full select-none"
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <marker
                id="causal-arrow"
                markerWidth="8"
                markerHeight="6"
                refX="7"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#a78bfa" />
              </marker>
            </defs>

            {/* Causal Edges */}
            {edges.map((edge, idx) => {
              const src = nodeMap.get(edge.source);
              const tgt = nodeMap.get(edge.target);
              if (!src || !tgt) return null;

              const dx = tgt.x - src.x;
              const startX = dx >= 0 ? src.x + NODE_WIDTH / 2 : src.x - NODE_WIDTH / 2;
              const endX = dx >= 0 ? tgt.x - NODE_WIDTH / 2 - 4 : tgt.x + NODE_WIDTH / 2 + 4;
              const midX = (startX + endX) / 2;
              const midY = (src.y + tgt.y) / 2;
              const confidencePct = Math.round(
                edge.confidence <= 1 ? edge.confidence * 100 : edge.confidence
              );
              const labelText = `${edge.relation} (${confidencePct}%)`;
              const pillWidth = Math.max(76, labelText.length * 6.2 + 12);

              return (
                <g key={`${edge.source}-${edge.target}-${idx}`}>
                  <path
                    d={`M ${startX} ${src.y} C ${midX} ${src.y}, ${midX} ${tgt.y}, ${endX} ${tgt.y}`}
                    fill="none"
                    stroke="#8b5cf6"
                    strokeWidth="1.75"
                    strokeDasharray="5 4"
                    markerEnd="url(#causal-arrow)"
                    className="opacity-90"
                  />
                  {/* Relation Label Pill */}
                  <rect
                    x={midX - pillWidth / 2}
                    y={midY - 10}
                    width={pillWidth}
                    height="18"
                    rx="4"
                    fill="#111622"
                    stroke="#2e2648"
                    strokeWidth="1"
                  />
                  <text
                    x={midX}
                    y={midY + 2}
                    textAnchor="middle"
                    fill="#c4b5fd"
                    fontSize="9.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {labelText}
                  </text>
                </g>
              );
            })}

            {/* Nodes */}
            {layoutNodes.map((node) => {
              const isSelected = selectedNode?.id === node.id;
              const isCulprit = Boolean(node.is_culprit);
              const displayService =
                node.service.length > 16 ? `${node.service.substring(0, 15)}…` : node.service;
              const displayLabel =
                node.label.length > 18 ? `${node.label.substring(0, 17)}…` : node.label;

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => handleNodeClick(node)}
                  className="cursor-pointer group"
                >
                  {/* Node Body */}
                  <rect
                    x={-NODE_WIDTH / 2}
                    y={-NODE_HEIGHT / 2}
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx="7"
                    fill={isCulprit ? "#16121e" : "#111622"}
                    stroke={isCulprit ? "#f43f5e" : isSelected ? "#a78bfa" : "#334155"}
                    strokeWidth={isCulprit || isSelected ? 1.8 : 1.2}
                    className="transition-colors group-hover:stroke-purple-400"
                  />

                  {/* Status Dot */}
                  <circle
                    cx={-NODE_WIDTH / 2 + 12}
                    cy={-6}
                    r="3.5"
                    fill={isCulprit ? "#f43f5e" : "#a78bfa"}
                  />

                  {/* Service Name */}
                  <text
                    x={-NODE_WIDTH / 2 + 22}
                    y={-3}
                    textAnchor="start"
                    fill="#f8fafc"
                    fontSize="10.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontWeight="600"
                  >
                    {displayService}
                  </text>

                  {/* Node Label */}
                  <text
                    x={-NODE_WIDTH / 2 + 12}
                    y={12}
                    textAnchor="start"
                    fill="#94a3b8"
                    fontSize="9"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {displayLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
