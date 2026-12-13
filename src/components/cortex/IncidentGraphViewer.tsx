import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { AlertOctagon, BrainCircuit } from "lucide-react";
import { useSvgGraphKeyboard } from "@/lib/use-svg-graph-keyboard";
import { ViewModeToggle } from "@/components/charts/ChartDataTable";
import type { IncidentGraph, IncidentGraphNode } from "@/types/cortex";

interface IncidentGraphViewerProps {
  graph: IncidentGraph;
  onSelectNode?: (node: IncidentGraphNode) => void;
}

const GRAPH_LIST_OPTIONS = [
  { value: "graph", label: "Graph" },
  { value: "list", label: "List" },
] as const;

export function IncidentGraphViewer({ graph, onSelectNode }: IncidentGraphViewerProps) {
  const [selectedNode, setSelectedNode] = useState<IncidentGraphNode | null>(null);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const svgId = useId();
  const titleId = `${svgId}-title`;
  const descId = `${svgId}-desc`;
  const arrowId = `${svgId.replace(/[^a-zA-Z0-9_-]/g, "")}-causal-arrow`;

  const nodes = graph.nodes || [];
  const edges = graph.edges || [];

  // Compute layered DAG positions
  const layoutNodes = nodes.map((node, idx) => {
    const total = nodes.length;
    const x = 80 + (idx * 520) / Math.max(1, total - 1);
    const y = 140 + (idx % 2 === 0 ? -40 : 40);
    return {
      ...node,
      x,
      y,
    };
  });

  const { focusedIndex, setNodeRef, getNodeA11yProps } = useSvgGraphKeyboard(layoutNodes.length);

  const nodeMap = new Map<string, typeof layoutNodes[0]>();
  for (const n of layoutNodes) {
    nodeMap.set(n.id, n);
  }

  const handleNodeClick = (node: IncidentGraphNode) => {
    setSelectedNode(node);
    if (onSelectNode) onSelectNode(node);
  };

  const culpritCount = nodes.filter((n) => Boolean(n.is_culprit)).length;

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3 shadow-sm">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-status-accent" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Causal Chain DAG
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[10px] font-mono">
            {nodes.length} causal steps • {edges.length} relations
          </Badge>
          <ViewModeToggle
            value={viewMode}
            onChange={setViewMode}
            options={GRAPH_LIST_OPTIONS}
            ariaLabel="Causal chain view mode"
          />
        </div>
      </div>

      {viewMode === "list" ? (
        <div className="min-h-48 max-h-72 overflow-auto rounded-lg border border-border/60 bg-background/50 p-3">
          {nodes.length === 0 ? (
            <div className="text-xs text-muted-foreground text-center py-8">
              No causal DAG available.
            </div>
          ) : (
            <ol aria-label="Causal chain steps" className="space-y-2">
              {layoutNodes.map((node, idx) => {
                const isSelected = selectedNode?.id === node.id;
                const isCulprit = Boolean(node.is_culprit);
                const outgoing = edges.filter((e) => e.source === node.id);
                return (
                  <li key={node.id}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleNodeClick(node)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isSelected
                          ? "border-primary bg-primary/10"
                          : "border-border bg-card hover:bg-muted/30"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {idx + 1}. {node.service}
                        </span>
                        {isCulprit && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-status-error-surface border border-status-error-border text-status-error text-[10px] font-mono font-bold">
                            <AlertOctagon className="h-3 w-3" aria-hidden="true" />
                            CULPRIT
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">
                        {node.label}
                      </p>
                      {outgoing.length > 0 && (
                        <div className="mt-1.5 text-[10px] font-mono text-muted-foreground">
                          Leads to:{" "}
                          {outgoing
                            .map((e) => {
                              const targetNode = nodeMap.get(e.target);
                              return `${targetNode?.service ?? e.target} via ${e.relation} (${Math.round(e.confidence * 100)}%)`;
                            })
                            .join("; ")}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      ) : (
        <div className="h-72 w-full bg-black/20 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
          {nodes.length === 0 ? (
            <div className="text-xs text-muted-foreground">No causal DAG available.</div>
          ) : (
            <svg
              role="group"
              aria-labelledby={titleId}
              aria-describedby={descId}
              className="w-full h-full select-none"
              viewBox="0 0 680 280"
            >
              <title id={titleId}>Incident Causal Chain Graph</title>
              <desc id={descId}>
                Directed acyclic graph with {nodes.length} causal steps, {culpritCount} identified culprit nodes, and {edges.length} causal relations. Use Tab to enter the graph, arrow keys to navigate nodes, and Enter or Space to select a node.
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

              {/* Causal Edges */}
              {edges.map((edge, idx) => {
                const src = nodeMap.get(edge.source);
                const tgt = nodeMap.get(edge.target);
                if (!src || !tgt) return null;

                return (
                  <g key={idx}>
                    <path
                      d={`M ${src.x} ${src.y} C ${(src.x + tgt.x) / 2} ${src.y}, ${(src.x + tgt.x) / 2} ${tgt.y}, ${tgt.x} ${tgt.y}`}
                      fill="none"
                      stroke="var(--graph-edge)"
                      strokeWidth="2"
                      strokeDasharray="4 2"
                      markerEnd={`url(#${arrowId})`}
                      className="opacity-90"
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
                );
              })}

              {/* Nodes */}
              {layoutNodes.map((node, idx) => {
                const isSelected = selectedNode?.id === node.id;
                const isFocused = focusedIndex === idx;
                const isCulprit = Boolean(node.is_culprit);
                const nodeLabel = `${node.service}: ${node.label}${isCulprit ? " (CULPRIT)" : ""}`;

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
                      <rect
                        x="-70"
                        y="-27"
                        width="140"
                        height="54"
                        rx="11"
                        fill="none"
                        stroke="var(--graph-focus-ring)"
                        strokeWidth="3"
                        data-focus-ring="true"
                      />
                    )}

                    {/* Culprit Ping */}
                    {isCulprit && (
                      <circle
                        r="28"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="2"
                        strokeOpacity="0.4"
                        className="animate-ping"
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
                      stroke={isCulprit ? "#ef4444" : isSelected ? "#3b82f6" : "var(--graph-node-border)"}
                      strokeWidth={isCulprit || isSelected ? 2.5 : 1.8}
                      className="transition-colors group-hover:stroke-purple-400"
                    />

                    {/* Visible CULPRIT Badge (WCAG 1.4.1 non-color cue) */}
                    {isCulprit && (
                      <g transform="translate(0, -32)" pointerEvents="none">
                        <rect
                          x="-28"
                          y="-9"
                          width="56"
                          height="16"
                          rx="8"
                          fill="#991b1b"
                          stroke="#fca5a5"
                          strokeWidth="1"
                        />
                        <text
                          x="0"
                          y="2"
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="8"
                          fontFamily="monospace"
                          fontWeight="bold"
                        >
                          CULPRIT
                        </text>
                      </g>
                    )}

                    {/* Icon & Label */}
                    <text
                      x="0"
                      y="-5"
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="10"
                      fontFamily="sans-serif"
                      fontWeight="bold"
                      pointerEvents="none"
                    >
                      {node.service}
                    </text>

                    <text
                      x="0"
                      y="10"
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="9"
                      fontFamily="monospace"
                      pointerEvents="none"
                    >
                      {node.label.length > 18 ? `${node.label.substring(0, 16)}…` : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      )}
    </div>
  );
}
