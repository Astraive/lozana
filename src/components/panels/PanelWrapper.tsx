import { useMemo, useState } from "react";
import { useQueryEvents } from "@/lib/hooks";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useAppStore } from "@/stores/app.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
  const interpolateQuery = useDashboardStore((s) => s.interpolateQuery);
  const timeRange = useAppStore((s) => s.timeRange);

  const finalQuery = interpolateQuery(panel.query);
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
      className={`bg-card border-border flex flex-col overflow-hidden transition-all shadow-sm ${
        isFullscreen
          ? "fixed inset-4 z-50 shadow-2xl ring-2 ring-primary bg-card/95 backdrop-blur"
          : "h-full w-full"
      }`}
    >
      <CardHeader className="p-3 pb-2 flex-shrink-0 flex flex-row items-center justify-between border-b border-border/50 bg-card/50">
        <div className="flex flex-col min-w-0 mr-2">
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

        <div className="flex items-center gap-1.5 shrink-0">
          {(queryResult.data?.has_more || queryResult.data?.truncated) && (
            <Badge
              variant="outline"
              className="text-[10px] px-1.5 py-0 border-amber-500/40 bg-amber-500/10 text-amber-400 mr-1 shrink-0"
              title={`Showing first ${(queryResult.data.rows?.length ?? 0).toLocaleString()} rows. More matching rows exist on the server.`}
            >
              Truncated
            </Badge>
          )}
          {queryResult.data?.duration_ms !== undefined && (
            <span className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-0.5 mr-0.5">
              <Zap className="h-2.5 w-2.5 text-amber-400" aria-hidden="true" />
              {queryResult.data.duration_ms}ms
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
