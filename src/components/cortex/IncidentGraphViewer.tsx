import { useId, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertOctagon,
  AlertTriangle,
  BrainCircuit,
  Focus,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  isEdgeInViewport,
  isPointInViewport,
  useSvgViewport,
} from "@/lib/svg-viewport";
import { useSvgGraphKeyboard } from "@/lib/use-svg-graph-keyboard";
import { ViewModeToggle } from "@/components/charts/ChartDataTable";
import type { IncidentGraph, IncidentGraphNode } from "@/types/cortex";

const INCIDENT_BASE_WIDTH = 680;
const INCIDENT_BASE_HEIGHT = 280;
const INCIDENT_CULL_MARGIN = 80;

interface IncidentGraphViewerProps {
  graph?: IncidentGraph | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectNode?: (node: IncidentGraphNode) => void;
}

const NODE_WIDTH = 144;
const NODE_HEIGHT = 44;

const GRAPH_LIST_OPTIONS = [
  { value: "graph", label: "Graph" },
  { value: "list", label: "List" },
] as const;

export function IncidentGraphViewer({
  graph,
  loading = false,
  error = null,
  onRetry,
  onSelectNode,
}: IncidentGraphViewerProps) {
  const [selectedNode, setSelectedNode] = useState<IncidentGraphNode | null>(null);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const svgId = useId();
  const titleId = `${svgId}-title`;
  const descId = `${svgId}-desc`;
  const arrowId = `${svgId.replace(/[^a-zA-Z0-9_-]/g, "")}-causal-arrow`;
  const viewport = useSvgViewport({
    baseWidth: INCIDENT_BASE_WIDTH,
    baseHeight: INCIDENT_BASE_HEIGHT,
  });

  const nodes = useMemo(() => graph?.nodes ?? [], [graph?.nodes]);
  const edges = useMemo(() => graph?.edges ?? [], [graph?.edges]);

  // Compute bounded layered DAG positions within the base viewport
  const layoutNodes = useMemo(
    () =>
      nodes.map((node, idx) => {
        const total = nodes.length;
        if (total === 1) {
          return { ...node, x: INCIDENT_BASE_WIDTH / 2, y: INCIDENT_BASE_HEIGHT / 2 };
        }
        const minX = NODE_WIDTH / 2 + 16;
        const maxX = INCIDENT_BASE_WIDTH - NODE_WIDTH / 2 - 16;
        const x = minX + (idx * (maxX - minX)) / (total - 1);
        const y = INCIDENT_BASE_HEIGHT / 2 + (idx % 2 === 0 ? -40 : 40);
        return {
          ...node,
          x,
          y,
        };
      }),
    [nodes]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, (typeof layoutNodes)[number]>();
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

  const { focusedIndex, setNodeRef, getNodeA11yProps } = useSvgGraphKeyboard(visibleNodes.length);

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
            {error ? "Unavailable" : `${nodes.length} nodes · ${edges.length} edges`}
          </Badge>
          {!loading && !error && (
            <ViewModeToggle
              value={viewMode}
              onChange={setViewMode}
              options={GRAPH_LIST_OPTIONS}
              ariaLabel="Causal chain view mode"
            />
          )}
        </div>
      </div>

      {loading ? (
        <div className="h-72 w-full bg-black/30 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
          <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin text-purple-400" aria-hidden="true" />
            <span>Loading causal graph…</span>
          </div>
        </div>
      ) : error ? (
        <div className="h-72 w-full bg-black/30 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
          <div
            className="flex flex-col items-center justify-center gap-2.5 px-6 text-center"
            role="status"
          >
            <AlertTriangle className="h-5 w-5 text-amber-400" aria-hidden="true" />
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
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry Graph
              </Button>
            )}
          </div>
        </div>
      ) : viewMode === "list" ? (
        <div className="min-h-48 max-h-72 overflow-auto rounded-lg border border-border/60 bg-background/50 p-3">
          {nodes.length === 0 ? (
            <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground text-center py-8">
              <span>No causal DAG available for this incident.</span>
              {onRetry && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onRetry}
                  className="h-7 text-xs gap-1.5"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry Graph
                </Button>
              )}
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
                              const confidencePct = Math.round(
                                e.confidence <= 1 ? e.confidence * 100 : e.confidence
                              );
                              return `${targetNode?.service ?? e.target} via ${e.relation} (${confidencePct}%)`;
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
        <div className="h-72 w-full bg-black/30 rounded-lg border border-border/60 relative overflow-hidden flex items-center justify-center">
          {nodes.length === 0 ? (
            <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground text-center px-4">
              <span>No causal DAG available for this incident.</span>
              {onRetry && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onRetry}
                  className="h-7 text-xs gap-1.5"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry Graph
                </Button>
              )}
            </div>
          ) : (
            <>
              <svg
                data-testid="incident-graph-svg"
                role="group"
                aria-labelledby={titleId}
                aria-describedby={descId}
                className={`w-full h-full select-none touch-none ${
                  viewport.isDragging ? "cursor-grabbing" : "cursor-grab"
                }`}
                viewBox={viewport.viewBox}
                preserveAspectRatio="xMidYMid meet"
                {...viewport.svgHandlers}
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
                    refX="7"
                    refY="3"
                    orient="auto"
                  >
                    <polygon points="0 0, 8 3, 0 6" fill="var(--graph-edge)" />
                  </marker>
                </defs>

                {/* Causal Edges */}
                {visibleEdges.map(({ edge, src, tgt, idx }) => {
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
                        stroke="var(--graph-edge)"
                        strokeWidth="1.75"
                        strokeDasharray="5 4"
                        markerEnd={`url(#${arrowId})`}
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
                {visibleNodes.map((node, idx) => {
                  const isSelected = selectedNode?.id === node.id;
                  const isFocused = focusedIndex === idx;
                  const isCulprit = Boolean(node.is_culprit);
                  const nodeLabel = `${node.service}: ${node.label}${isCulprit ? " (CULPRIT)" : ""}`;
                  const displayService =
                    node.service.length > 16 ? `${node.service.substring(0, 15)}…` : node.service;
                  const displayLabel =
                    node.label.length > 18 ? `${node.label.substring(0, 17)}…` : node.label;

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
                          x={-NODE_WIDTH / 2 - 5}
                          y={-NODE_HEIGHT / 2 - 5}
                          width={NODE_WIDTH + 10}
                          height={NODE_HEIGHT + 10}
                          rx="10"
                          fill="none"
                          stroke="var(--graph-focus-ring)"
                          strokeWidth="3"
                          data-focus-ring="true"
                        />
                      )}

                      {/* Static Culprit Ring */}
                      {isCulprit && !isFocused && (
                        <rect
                          x={-NODE_WIDTH / 2 - 5}
                          y={-NODE_HEIGHT / 2 - 5}
                          width={NODE_WIDTH + 10}
                          height={NODE_HEIGHT + 10}
                          rx="10"
                          fill="none"
                          stroke="#f43f5e"
                          strokeWidth="1.5"
                          strokeOpacity="0.6"
                        />
                      )}

                      {/* Static Selection Ring */}
                      {isSelected && !isCulprit && !isFocused && (
                        <rect
                          x={-NODE_WIDTH / 2 - 5}
                          y={-NODE_HEIGHT / 2 - 5}
                          width={NODE_WIDTH + 10}
                          height={NODE_HEIGHT + 10}
                          rx="10"
                          fill="none"
                          stroke="#a78bfa"
                          strokeWidth="1.5"
                          strokeOpacity="0.6"
                        />
                      )}

                      {/* Node Body */}
                      <rect
                        x={-NODE_WIDTH / 2}
                        y={-NODE_HEIGHT / 2}
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx="7"
                        fill={isCulprit ? "#16121e" : "#111622"}
                        stroke={isCulprit ? "#f43f5e" : isSelected ? "#a78bfa" : "var(--graph-node-border)"}
                        strokeWidth={isCulprit || isSelected ? 1.8 : 1.4}
                        className="transition-colors group-hover:stroke-purple-400"
                      />

                      {/* Visible CULPRIT Badge (WCAG 1.4.1 non-color cue) */}
                      {isCulprit && (
                        <g transform="translate(0, -30)" pointerEvents="none">
                          <rect
                            x="-28"
                            y="-8"
                            width="56"
                            height="16"
                            rx="8"
                            fill="#991b1b"
                            stroke="#fca5a5"
                            strokeWidth="1"
                          />
                          <text
                            x="0"
                            y="3"
                            textAnchor="middle"
                            fill="#ffffff"
                            fontSize="8"
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            fontWeight="bold"
                          >
                            CULPRIT
                          </text>
                        </g>
                      )}

                      {/* Static Status Dot */}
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
                        pointerEvents="none"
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
                        pointerEvents="none"
                      >
                        {displayLabel}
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
      )}
    </div>
  );
}
