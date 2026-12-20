import { useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useQueryEvents } from "@/lib/hooks";
import { useAppStore } from "@/stores/app.store";
import { interpolateDashboardQuery, useDashboardStore } from "@/stores/dashboard.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import { LiveStatus } from "@/components/ui/live-status";
import { AsyncStateCard } from "@/components/ui/async-state-card";
import {
  MoreVertical,
  Edit2,
  Copy,
  Trash2,
  Maximize2,
  Minimize2,
  RefreshCw,
  AlertCircle,
  Zap,
  GripVertical,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { Panel } from "@/types/dashboard";
import type { QueryResult } from "@/types/event";
import { getQueryResultCompleteness } from "@/lib/events/pagination";
import { isPanelQueryEnabled } from "./panel-query-enabled";
import { usePanelLayout } from "./PanelLayoutContext";
import {
  ChartDataTable,
  ViewModeToggle,
  type PanelTableData,
} from "@/components/charts/ChartDataTable";

export type { PanelTableData };

const CHART_TABLE_OPTIONS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const;

const PANEL_STATUS_THROTTLE_MS = 5000;
const WIDTH_PRESETS = [3, 4, 6, 8, 12] as const;
const HEIGHT_PRESETS = [
  { label: "S", h: 3 },
  { label: "M", h: 4 },
  { label: "L", h: 6 },
] as const;

function isHeightPresetActive(currentH: number, presetH: number): boolean {
  if (presetH === 3) return currentH <= 3;
  if (presetH === 4) return currentH > 3 && currentH <= 5;
  return currentH >= 6;
}

function RouterOpenInExploreMenuItem({ query }: { query: string }) {
  const navigate = useNavigate();
  return (
    <DropdownMenuItem
      onClick={() => navigate(`/explore?q=${encodeURIComponent(query)}`)}
      className="gap-2"
    >
      <ExternalLink className="h-3 w-3" aria-hidden="true" /> Open in Explore
    </DropdownMenuItem>
  );
}

function OpenInExploreMenuItem({ query }: { query: string }) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterOpenInExploreMenuItem query={query} />;
  }
  return (
    <DropdownMenuItem
      onClick={() => {
        window.location.assign(`/explore?q=${encodeURIComponent(query)}`);
      }}
      className="gap-2"
    >
      <ExternalLink className="h-3 w-3" aria-hidden="true" /> Open in Explore
    </DropdownMenuItem>
  );
}

interface PanelWrapperProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
  /** Set to false to stop the panel's event query (e.g. while a log stream is paused). */
  enabled?: boolean;
  refetchInterval?: number | false;
  /** Optional concise accessible summary rendered below/beside the title. */
  summary?: string | ((data: QueryResult | undefined) => string | undefined);
  /** Optional builder returning semantic table rows so users can switch to Table view. */
  tableData?: (data: QueryResult | undefined) => PanelTableData | null;
  children: (data: QueryResult | undefined, isLoading: boolean, error: Error | null) => React.ReactNode;
}

export function PanelWrapper({
  panel,
  onEdit,
  onDelete,
  onDuplicate,
  enabled = true,
  refetchInterval,
  summary,
  tableData,
  children,
}: PanelWrapperProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const finalQuery = useDashboardStore((s) =>
    s.variableValues
      ? interpolateDashboardQuery(panel.query, s.variableValues)
      : s.interpolateQuery
        ? s.interpolateQuery(panel.query)
        : panel.query
  );
  const isEditingLayout = useDashboardStore((s) => s.isEditingLayout);
  const layout = usePanelLayout();
  const timeRange = useAppStore((s) => s.timeRange);
  const scopedQuery = useMemo(
    () => applyTimeRangeToLql(finalQuery, timeRange),
    [finalQuery, timeRange],
  );
  const queryResult = useQueryEvents(
    scopedQuery.query,
    scopedQuery.parameters,
    500,
    isPanelQueryEnabled(panel, enabled),
    undefined,
    refetchInterval,
  );

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
  };

  const durationMs = queryResult.data?.duration_ms;
  const hasError = Boolean(queryResult.error);
  const hasData = Boolean(queryResult.data) && !hasError;
  const completeness = hasData ? getQueryResultCompleteness(queryResult.data) : undefined;
  const isTruncated = completeness === "truncated";
  const isCompletenessUnknown = completeness === "unknown";

  const [statusMessage, setStatusMessage] = useState<string>(() => {
    if (hasError) return "";
    if (queryResult.isFetching) return `Loading ${panel.title}...`;
    if (durationMs !== undefined) return `${panel.title} updated in ${durationMs}ms`;
    return "";
  });
  const lastCompletedAtRef = useRef<number>(0);

  useEffect(() => {
    let nextMessage: string | null = null;
    const now = Date.now();
    const withinThrottle =
      lastCompletedAtRef.current > 0 &&
      now - lastCompletedAtRef.current < PANEL_STATUS_THROTTLE_MS;

    if (hasError) {
      nextMessage = "";
    } else if (queryResult.isFetching) {
      if (!withinThrottle) {
        nextMessage =
          lastCompletedAtRef.current > 0
            ? `Refreshing ${panel.title}...`
            : `Loading ${panel.title}...`;
      }
    } else if (durationMs !== undefined) {
      if (!withinThrottle) {
        lastCompletedAtRef.current = now;
        nextMessage = `${panel.title} updated in ${durationMs}ms`;
      }
    }

    if (nextMessage === null) return;
    const timer = setTimeout(() => {
      setStatusMessage(nextMessage);
    }, 0);
    return () => clearTimeout(timer);
  }, [panel.title, queryResult.isFetching, durationMs, hasError]);

  const showLayoutControls = isEditingLayout && layout !== null;
  const canOpenInExplore = panel.type !== "markdown";

  const resolvedSummary =
    typeof summary === "function"
      ? !queryResult.isLoading && !queryResult.error
        ? summary(queryResult.data)
        : undefined
      : summary;

  const resolvedTable =
    tableData && !queryResult.isLoading && !queryResult.error
      ? tableData(queryResult.data)
      : null;

  const hasTableToggle = Boolean(resolvedTable && resolvedTable.rows.length > 0);
  const activeView = hasTableToggle ? viewMode : "chart";

  return (
    <Card
      className={`bg-card flex flex-col overflow-hidden transition-all shadow-sm ${
        isFullscreen
          ? "fixed inset-4 z-50 shadow-2xl ring-2 ring-primary bg-card/95 backdrop-blur border-border"
          : "h-full w-full"
      } ${
        showLayoutControls
          ? layout.isDragOver
            ? "ring-2 ring-primary border-primary/60"
            : "ring-1 ring-primary/40"
          : isEditingLayout
          ? "ring-1 ring-primary/40"
          : ""
      }`}
    >
      <CardHeader className="p-3 pb-2 flex-shrink-0 flex flex-col gap-2 border-b border-border/50 bg-card/50">
        <div className="flex flex-row items-center justify-between gap-2 min-w-0">
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5 overflow-hidden min-w-0">
              {showLayoutControls && (
                <span
                  className="text-muted-foreground/70 hover:text-foreground cursor-grab active:cursor-grabbing flex-shrink-0"
                  title="Drag to reorder"
                  aria-label={`Drag ${panel.title} to reorder`}
                >
                  <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
              <CardTitle as="h2" className="text-xs font-semibold tracking-tight text-foreground truncate" title={panel.title}>
                {panel.title}
              </CardTitle>
              {panel.description && (
                <span className="text-[10px] text-muted-foreground truncate hidden sm:inline" title={panel.description}>
                  — {panel.description}
                </span>
              )}
            </div>
            {resolvedSummary && (
              <p className="text-[10px] font-mono text-muted-foreground truncate mt-0.5">
                {resolvedSummary}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isTruncated && (
              <Badge
                variant="warning"
                className="text-[10px] px-1.5 py-0 mr-1 shrink-0"
                title={`Showing first ${(queryResult.data?.rows?.length ?? 0).toLocaleString()} rows. More matching rows exist on the server.`}
              >
                Truncated
              </Badge>
            )}
            {isCompletenessUnknown && (
              <Badge
                variant="warning"
                className="text-[10px] px-1.5 py-0 mr-1 shrink-0"
                title={
                  (queryResult.data?.rows?.length ?? 0) > 0
                    ? `Collector did not return truncation metadata for these ${(queryResult.data?.rows?.length ?? 0).toLocaleString()} rows; results may be incomplete or capped at the server limit.`
                    : "Collector did not return truncation metadata for this empty response; matching rows may still exist on the server."
                }
              >
                Completeness unknown
              </Badge>
            )}
            {durationMs !== undefined && (
              <span className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-0.5 mr-0.5">
                <Zap className="h-2.5 w-2.5 text-status-warning" aria-hidden="true" />
                {durationMs}ms
              </span>
            )}

            {queryResult.isFetching && (
              <RefreshCw className="h-3 w-3 animate-spin text-muted-foreground mr-0.5" aria-hidden="true" />
            )}

            {hasTableToggle && (
              <ViewModeToggle
                value={activeView}
                onChange={setViewMode}
                options={CHART_TABLE_OPTIONS}
                ariaLabel={`${panel.title} view mode`}
              />
            )}

            <LiveStatus as="span" srOnly busy={queryResult.isFetching}>
              {statusMessage}
            </LiveStatus>

            <IconButton
              label={`Fullscreen ${panel.title}`}
              pressed={isFullscreen}
              variant="ghost"
              size="sm"
              onClick={toggleFullscreen}
              className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
            >
              {isFullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            </IconButton>

            {(onEdit || onDelete || onDuplicate) && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <IconButton
                      label={`${panel.title} actions`}
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0 text-muted-foreground"
                    />
                  }
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44 text-xs">
                  {canOpenInExplore && <OpenInExploreMenuItem query={finalQuery} />}
                  {onEdit && (
                    <DropdownMenuItem onClick={() => onEdit(panel)} className="gap-2">
                      <Edit2 className="h-3 w-3" aria-hidden="true" /> Edit Panel
                    </DropdownMenuItem>
                  )}
                  {onDuplicate && (
                    <DropdownMenuItem onClick={() => onDuplicate(panel.id)} className="gap-2">
                      <Copy className="h-3 w-3" aria-hidden="true" /> Duplicate
                    </DropdownMenuItem>
                  )}
                  {onDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => onDelete(panel.id)}
                        className="gap-2 text-destructive focus:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        {showLayoutControls && (
          <div
            className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-border/40"
            data-testid="panel-layout-controls"
          >
            <div className="flex items-center gap-1" role="group" aria-label={`Reorder ${panel.title}`}>
              <button
                type="button"
                onClick={layout.onMoveBackward}
                disabled={layout.index === 0}
                aria-label={`Move ${panel.title} backward`}
                title="Move backward"
                className="h-5 w-5 inline-flex items-center justify-center rounded bg-background border border-border text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={layout.onMoveForward}
                disabled={layout.index >= layout.totalPanels - 1}
                aria-label={`Move ${panel.title} forward`}
                title="Move forward"
                className="h-5 w-5 inline-flex items-center justify-center rounded bg-background border border-border text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div
                className="inline-flex items-center rounded bg-background border border-border overflow-hidden text-[10px] font-mono"
                role="group"
                aria-label={`Width presets for ${panel.title}`}
              >
                {WIDTH_PRESETS.map((w) => {
                  const active = panel.position.w === w;
                  return (
                    <button
                      key={w}
                      type="button"
                      onClick={() => layout.onResizeWidth(w)}
                      aria-label={`Set ${panel.title} width to ${w} columns`}
                      aria-pressed={active}
                      className={`px-1.5 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary ${
                        active
                          ? "bg-primary text-primary-foreground font-semibold"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                      }`}
                    >
                      {w}
                    </button>
                  );
                })}
              </div>

              <div
                className="inline-flex items-center rounded bg-background border border-border overflow-hidden text-[10px] font-mono"
                role="group"
                aria-label={`Height presets for ${panel.title}`}
              >
                {HEIGHT_PRESETS.map(({ label, h }) => {
                  const active = isHeightPresetActive(panel.position.h, h);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => layout.onResizeHeight(h)}
                      aria-label={`Set ${panel.title} height to ${label}`}
                      aria-pressed={active}
                      className={`px-1.5 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary ${
                        active
                          ? "bg-muted text-foreground font-semibold"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-3 flex-1 overflow-auto flex flex-col">
        {queryResult.error ? (
          <AsyncStateCard
            variant="inline"
            state="error"
            icon={<AlertCircle className="h-6 w-6 text-destructive" />}
            description={queryResult.error.message}
            className="flex-1 p-4 space-y-2 text-destructive"
            descriptionClassName="text-xs font-mono text-destructive"
          />
        ) : activeView === "table" && resolvedTable ? (
          <ChartDataTable table={resolvedTable} />
        ) : (
          children(queryResult.data, queryResult.isLoading, queryResult.error)
        )}
      </CardContent>
    </Card>
  );
}
