import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryEvents } from "@/lib/hooks";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useAppStore } from "@/stores/app.store";
import { applyTimeRangeToLql } from "@/lib/lql/query-contract";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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

const PANEL_STATUS_THROTTLE_MS = 5000;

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

  const durationMs = queryResult.data?.duration_ms;
  const hasError = Boolean(queryResult.error);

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
          {durationMs !== undefined && (
            <span className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-0.5 mr-0.5">
              <Zap aria-hidden="true" className="h-2.5 w-2.5 text-amber-400" />
              {durationMs}ms
            </span>
          )}

          {queryResult.isFetching && (
            <RefreshCw aria-hidden="true" className="h-3 w-3 animate-spin text-muted-foreground mr-0.5" />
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
