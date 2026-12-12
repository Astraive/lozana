import { useEffect, useRef, useState } from "react";
import { useQueryEvents } from "@/lib/hooks";
import { useDashboardStore } from "@/stores/dashboard.store";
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

const PANEL_STATUS_THROTTLE_MS = 5000;

interface PanelWrapperProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
  /** Set to false to stop the panel's event query (e.g. while a log stream is paused). */
  enabled?: boolean;
  refetchInterval?: number | false;
  children: (data: QueryResult | undefined, isLoading: boolean, error: Error | null) => React.ReactNode;
}

export function PanelWrapper({
  panel,
  onEdit,
  onDelete,
  onDuplicate,
  enabled = true,
  refetchInterval,
  children,
}: PanelWrapperProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const interpolateQuery = useDashboardStore((s) => s.interpolateQuery);
  const isEditingLayout = useDashboardStore((s) => s.isEditingLayout);

  const finalQuery = interpolateQuery(panel.query);
  const queryResult = useQueryEvents(
    finalQuery,
    {},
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

  return (
    <Card
      className={`bg-card border-border flex flex-col overflow-hidden transition-all shadow-sm ${
        isFullscreen
          ? "fixed inset-4 z-50 shadow-2xl ring-2 ring-primary bg-card/95 backdrop-blur"
          : "h-full w-full"
      } ${isEditingLayout ? "ring-1 ring-primary/40" : ""}`}
    >
      <CardHeader className="p-3 pb-2 flex-shrink-0 flex flex-row items-center justify-between border-b border-border/50 bg-card/50">
        <div className="flex items-center gap-2 overflow-hidden mr-2">
          <CardTitle className="text-xs font-semibold tracking-tight text-foreground truncate" title={panel.title}>
            {panel.title}
          </CardTitle>
          {panel.description && (
            <span className="text-[10px] text-muted-foreground truncate hidden sm:inline" title={panel.description}>
              — {panel.description}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {durationMs !== undefined && (
            <span className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-0.5 mr-1">
              <Zap aria-hidden="true" className="h-2.5 w-2.5 text-amber-400" />
              {durationMs}ms
            </span>
          )}

          {queryResult.isFetching && (
            <RefreshCw aria-hidden="true" className="h-3 w-3 animate-spin text-muted-foreground mr-1" />
          )}

          <LiveStatus as="span" srOnly busy={queryResult.isFetching}>
            {statusMessage}
          </LiveStatus>

          <Button
            variant="ghost"
            size="sm"
            onClick={toggleFullscreen}
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            {isFullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </Button>

          {(onEdit || onDelete || onDuplicate) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-muted-foreground">
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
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
        ) : (
          children(queryResult.data, queryResult.isLoading, queryResult.error)
        )}
      </CardContent>
    </Card>
  );
}
