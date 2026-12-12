import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { PanelWrapper } from "./PanelWrapper";
import { VirtualizedLogList } from "@/components/common/VirtualizedLogList";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Play, Pause } from "lucide-react";
import { resolveDisplayRows } from "@/lib/panel-math";
import type { Panel } from "@/types/dashboard";

interface LogStreamPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

function getBaseRowKey(row: Record<string, unknown>): string {
  if (typeof row.event_id === "string" && row.event_id.length > 0) {
    return row.event_id;
  }
  if (typeof row.id === "string" && row.id.length > 0) {
    return row.id;
  }
  if (typeof row.id === "number") {
    return String(row.id);
  }
  const timestamp = row.timestamp !== undefined && row.timestamp !== null ? String(row.timestamp) : "";
  const service = row.service !== undefined && row.service !== null ? String(row.service) : "";
  const level = row.level !== undefined && row.level !== null ? String(row.level) : "";
  const message = row.message ?? row.event;
  const content = message !== undefined && message !== null ? String(message) : "";
  return `${timestamp}|${service}|${level}|${content}`;
}

interface LogStreamBodyProps {
  rows: Record<string, unknown>[];
  liveRows: Record<string, unknown>[];
  paused: boolean;
  onTogglePause: (liveRows: Record<string, unknown>[]) => void;
}

function LogStreamBody({ rows, liveRows, paused, onTogglePause }: LogStreamBodyProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followBottomRef = useRef(true);
  const displayedRowCountRef = useRef(0);

  useEffect(() => {
    const element = scrollRef.current;
    const appendedRows = rows.length > displayedRowCountRef.current;
    displayedRowCountRef.current = rows.length;
    if (element && appendedRows && !paused && followBottomRef.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [rows.length, paused]);

  const rowKeys = useMemo(() => {
    const counts = new Map<string, number>();
    return rows.map((row) => {
      const baseKey = getBaseRowKey(row);
      const seen = counts.get(baseKey) ?? 0;
      counts.set(baseKey, seen + 1);
      return seen === 0 ? baseKey : `${baseKey}#${seen}`;
    });
  }, [rows]);

  const getItemKey = useCallback(
    (_row: Record<string, unknown>, index: number) => rowKeys[index] ?? index,
    [rowKeys]
  );

  const renderRow = useCallback((r: Record<string, unknown>) => {
    const level = String(r.level ?? "info").toLowerCase();
    const time = String(r.timestamp ?? "").substring(11, 19);
    const service = String(r.service ?? "sys");
    const msg = String(r.message ?? r.event ?? JSON.stringify(r));

    return (
      <div className="flex items-start gap-2 leading-tight py-0.5 hover:bg-white/5 rounded px-1">
        <span className="text-muted-foreground/60 text-[10px] select-none">{time}</span>
        <Badge
          variant="outline"
          className={`text-[9px] uppercase px-1 py-0 ${
            level === "error" || level === "fatal"
              ? "text-red-400 border-red-500/30"
              : level === "warn"
              ? "text-amber-400 border-amber-500/30"
              : "text-blue-400 border-blue-500/30"
          }`}
        >
          {level}
        </Badge>
        <span className="text-purple-400 text-[10px]">{service}</span>
        <span className="text-foreground truncate flex-1">{msg}</span>
      </div>
    );
  }, []);

  return (
    <div className="flex-1 flex flex-col overflow-hidden space-y-2">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground border-b border-border/40 pb-1">
        <span className="flex items-center gap-1.5 font-mono">
          <span className={`h-2 w-2 rounded-full ${paused ? "bg-amber-400" : "bg-emerald-400 animate-pulse"}`} />
          {paused ? "Paused" : "Live"}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onTogglePause(liveRows)}
            className="h-5 text-[10px] px-1.5 gap-1"
          >
            {paused ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
            {paused ? "Resume" : "Pause"}
          </Button>
        </div>
      </div>

      <VirtualizedLogList
        items={rows}
        estimateSize={24}
        overscan={10}
        rowGap={4}
        getItemKey={getItemKey}
        renderRow={renderRow}
        scrollRef={scrollRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          followBottomRef.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <= 24;
        }}
        className="flex-1 overflow-y-auto font-mono text-[11px] p-1 bg-black/30 rounded border border-border/40"
        emptyState={
          <div className="text-center py-6 text-muted-foreground/60">
            Waiting for live events...
          </div>
        }
      />
    </div>
  );
}

export function LogStreamPanel({ panel, onEdit, onDelete, onDuplicate }: LogStreamPanelProps) {
  const [paused, setPaused] = useState(false);
  const [frozenRows, setFrozenRows] = useState<Record<string, unknown>[] | null>(null);

  const togglePause = (liveRows: Record<string, unknown>[]) => {
    if (paused) {
      setFrozenRows(null);
      setPaused(false);
    } else {
      // Snapshot the current rows so the view stops updating while paused.
      setFrozenRows(liveRows);
      setPaused(true);
    }
  };

  return (
    <PanelWrapper
      panel={panel}
      onEdit={onEdit}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      enabled={!paused}
      refetchInterval={paused ? false : 5_000}
    >
      {(data, isLoading) => {
        if (isLoading) {
          return (
            <div className="flex-1 flex items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          );
        }

        const liveRows = data?.rows ?? [];
        const rows = resolveDisplayRows(liveRows, paused, frozenRows);

        return (
          <LogStreamBody
            rows={rows}
            liveRows={liveRows}
            paused={paused}
            onTogglePause={togglePause}
          />
        );
      }}
    </PanelWrapper>
  );
}
