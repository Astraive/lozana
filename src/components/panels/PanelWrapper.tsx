import { useMemo, useState } from "react";
import { useQueryEvents } from "@/lib/hooks";
import { useAppStore } from "@/stores/app.store";
import { interpolateDashboardQuery, useDashboardStore } from "@/stores/dashboard.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  ChevronLeft,
  ChevronRight,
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
import { isPanelQueryEnabled } from "./panel-query-enabled";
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

const WIDTH_PRESETS = [3, 4, 6, 8, 12];
const HEIGHT_PRESETS = [3, 4, 5, 6, 8];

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
  const variableValues = useDashboardStore((s) => s.variableValues);
  const interpolateQuery = useDashboardStore((s) => s.interpolateQuery);
  const isEditingLayout = useDashboardStore((s) => s.isEditingLayout);
  const activePanels = useDashboardStore(
    (s) => s.dashboards?.find((d) => d.id === s.activeDashboardId)?.panels ?? s.dashboards?.[0]?.panels
  );
  const movePanelInActiveDashboard = useDashboardStore((s) => s.movePanelInActiveDashboard);
  const resizePanelInActiveDashboard = useDashboardStore((s) => s.resizePanelInActiveDashboard);
  const timeRange = useAppStore((s) => s.timeRange);

  const finalQuery = variableValues
    ? interpolateDashboardQuery(panel.query, variableValues)
    : interpolateQuery
      ? interpolateQuery(panel.query)
      : panel.query;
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

  const panelIndex = activePanels ? activePanels.findIndex((p) => p.id === panel.id) : -1;
  const panelCount = activePanels?.length ?? 0;
  const showLayoutControls =
    isEditingLayout && panelIndex !== -1 && Boolean(onEdit || onDelete || onDuplicate);

  const widthOptions = WIDTH_PRESETS.includes(panel.position.w)
    ? WIDTH_PRESETS
    : [...WIDTH_PRESETS, panel.position.w].sort((a, b) => a - b);
  const heightOptions = HEIGHT_PRESETS.includes(panel.position.h)
    ? HEIGHT_PRESETS
    : [...HEIGHT_PRESETS, panel.position.h].sort((a, b) => a - b);

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
  };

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
      } ${showLayoutControls ? "border-primary/40 ring-1 ring-primary/30" : "border-border"}`}
    >
      <CardHeader className="p-3 pb-2 flex-shrink-0 flex flex-row items-center justify-between gap-2 border-b border-border/50 bg-card/50">
        <div className="flex flex-col min-w-0 flex-1">
          <div className="flex items-center gap-2 overflow-hidden">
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

        <div className="flex items-center gap-1 shrink-0">
          {showLayoutControls && (
            <div className="flex items-center gap-1 mr-0.5" role="group" aria-label={`Layout controls for ${panel.title}`}>
              <button
                type="button"
                aria-label={`Move ${panel.title} earlier`}
                title="Move earlier"
                disabled={panelIndex <= 0}
                onClick={() => movePanelInActiveDashboard(panel.id, "earlier")}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Move ${panel.title} later`}
                title="Move later"
                disabled={panelIndex >= panelCount - 1}
                onClick={() => movePanelInActiveDashboard(panel.id, "later")}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <select
                aria-label={`Width for ${panel.title}`}
                title="Panel width"
                value={panel.position.w}
                onChange={(e) => resizePanelInActiveDashboard(panel.id, { w: Number(e.target.value) })}
                className="h-5 rounded bg-primary/15 px-1 font-mono text-[10px] font-medium text-primary ring-1 ring-primary/30 focus:outline-none focus:ring-primary cursor-pointer"
              >
                {widthOptions.map((w) => (
                  <option key={w} value={w} className="bg-background text-foreground">
                    {w} col
                  </option>
                ))}
              </select>
              <select
                aria-label={`Height for ${panel.title}`}
                title="Panel height"
                value={panel.position.h}
                onChange={(e) => resizePanelInActiveDashboard(panel.id, { h: Number(e.target.value) })}
                className="h-5 rounded bg-muted/60 px-1 font-mono text-[10px] font-medium text-muted-foreground ring-1 ring-border focus:outline-none focus:ring-primary cursor-pointer"
              >
                {heightOptions.map((h) => (
                  <option key={h} value={h} className="bg-background text-foreground">
                    {h}h
                  </option>
                ))}
              </select>
            </div>
          )}

          {!showLayoutControls && queryResult.data?.duration_ms !== undefined && (
            <span className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-0.5 mr-0.5">
              <Zap className="h-2.5 w-2.5 text-amber-400" aria-hidden="true" />
              {queryResult.data.duration_ms}ms
            </span>
          )}

          {queryResult.isFetching && (
            <RefreshCw className="h-3 w-3 animate-spin text-muted-foreground mr-0.5" aria-hidden="true" />
          )}

          {!showLayoutControls && hasTableToggle && (
            <ViewModeToggle
              value={activeView}
              onChange={setViewMode}
              options={CHART_TABLE_OPTIONS}
              ariaLabel={`${panel.title} view mode`}
            />
          )}

          {!showLayoutControls && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? `Exit fullscreen ${panel.title}` : `Fullscreen ${panel.title}`}
              className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
              )}
            </Button>
          )}

          {(onEdit || onDelete || onDuplicate) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${panel.title} actions`}
                    className="h-6 w-6 p-0 text-muted-foreground"
                  />
                }
              >
                <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36 text-xs">
                {onEdit && (
                  <DropdownMenuItem onClick={() => onEdit(panel)} className="gap-2">
                    <Edit2 className="h-3 w-3" /> Edit Panel
                  </DropdownMenuItem>
                )}
                {onDuplicate && (
                  <DropdownMenuItem onClick={() => onDuplicate(panel.id)} className="gap-2">
                    <Copy className="h-3 w-3" /> Duplicate
                  </DropdownMenuItem>
                )}
                {onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => onDelete(panel.id)}
                      className="gap-2 text-destructive focus:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-3 flex-1 overflow-auto flex flex-col">
        {queryResult.error ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2 text-destructive">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
            <p className="text-xs font-mono">{queryResult.error.message}</p>
          </div>
        ) : activeView === "table" && resolvedTable ? (
          <ChartDataTable table={resolvedTable} />
        ) : (
          children(queryResult.data, queryResult.isLoading, queryResult.error)
        )}
      </CardContent>
    </Card>
  );
}
