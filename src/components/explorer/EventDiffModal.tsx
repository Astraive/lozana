import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Split, ArrowLeftRight, Trash2 } from "lucide-react";
import { getStableRowKey } from "@/components/explorer/EventDataGrid";
import type { LozaEvent } from "@/types/event";

interface EventDiffModalProps {
  events: (LozaEvent | Record<string, unknown>)[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClearDiff?: () => void;
}

const PRIMARY_LABEL_KEYS = [
  "event",
  "event_id",
  "route",
  "service",
  "trace_id",
  "bin",
  "bin_timestamp",
  "status_code",
] as const;

function getRowDisplayLabel(
  row: LozaEvent | Record<string, unknown>,
  fallback: string,
): string {
  const record = row as Record<string, unknown>;
  for (const key of PRIMARY_LABEL_KEYS) {
    const val = record[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return String(val);
    }
  }
  for (const [key, val] of Object.entries(record)) {
    if (key === "attrs" || key === "process" || key === "checkpoints") continue;
    if (val !== undefined && val !== null && typeof val !== "object" && String(val).trim() !== "") {
      return String(val);
    }
  }
  const stableKey = getStableRowKey(row);
  return stableKey || fallback;
}

function isCanonicalDiffRow(row: LozaEvent | Record<string, unknown>): boolean {
  const record = row as Record<string, unknown>;
  return Boolean(
    (record.event_id !== undefined && record.event_id !== null && String(record.event_id).trim() !== "") ||
      (record.event !== undefined && record.event !== null && String(record.event).trim() !== ""),
  );
}

export function EventDiffModal({
  events,
  open,
  onOpenChange,
  onClearDiff,
}: EventDiffModalProps) {
  const [swapped, setSwapped] = useState(false);
  const [onlyDifferences, setOnlyDifferences] = useState(false);

  if (!open || events.length < 2) return null;

  const left = swapped ? events[1] : events[0];
  const right = swapped ? events[0] : events[1];

  const leftIsCanonical = isCanonicalDiffRow(left);
  const rightIsCanonical = isCanonicalDiffRow(right);
  const leftLabel = getRowDisplayLabel(left, "Row A");
  const rightLabel = getRowDisplayLabel(right, "Row B");
  const leftService = left.service !== undefined && left.service !== null && String(left.service).trim() !== "" ? String(left.service) : "";
  const leftLevel = left.level !== undefined && left.level !== null && String(left.level).trim() !== "" ? String(left.level) : "";
  const rightService = right.service !== undefined && right.service !== null && String(right.service).trim() !== "" ? String(right.service) : "";
  const rightLevel = right.level !== undefined && right.level !== null && String(right.level).trim() !== "" ? String(right.level) : "";

  // Collect all distinct keys
  const allKeys = Array.from(
    new Set([...Object.keys(left), ...Object.keys(right)])
  ).sort();

  // Also collect all attrs keys
  const leftAttrs = (left.attrs && typeof left.attrs === "object" ? left.attrs : {}) as Record<string, unknown>;
  const rightAttrs = (right.attrs && typeof right.attrs === "object" ? right.attrs : {}) as Record<string, unknown>;
  const allAttrKeys = Array.from(
    new Set([...Object.keys(leftAttrs), ...Object.keys(rightAttrs)])
  ).sort();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader className="pb-3 border-b border-border">
          <div className="flex items-center justify-between">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Split className="h-4 w-4 text-purple-400" />
              Event Comparison Diff
            </DialogTitle>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setOnlyDifferences((prev) => !prev)}
                className={`h-7 text-xs ${onlyDifferences ? "bg-primary/20 text-primary" : ""}`}
              >
                {onlyDifferences ? "Show All Fields" : "Show Diffs Only"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSwapped((prev) => !prev)}
                className="h-7 text-xs gap-1"
              >
                <ArrowLeftRight className="h-3 w-3" />
                Swap
              </Button>
              {onClearDiff && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onClearDiff();
                    onOpenChange(false);
                  }}
                  className="h-7 text-xs text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
          <DialogDescription className="text-xs">
            Comparing {leftIsCanonical && rightIsCanonical ? "event" : "row"}{" "}
            <code>{left.event_id ? String(left.event_id) : leftLabel}</code> against{" "}
            <code>{right.event_id ? String(right.event_id) : rightLabel}</code>
          </DialogDescription>
        </DialogHeader>

        {/* Side-by-side header cards */}
        <div className="grid grid-cols-2 gap-4 pt-2">
          <div className="p-3 bg-muted/40 rounded-lg border border-border/70 space-y-1">
            <Badge variant="outline" className="text-[10px] font-mono">
              {leftIsCanonical ? "Event A (Left)" : "Row A (Left)"}
            </Badge>
            <h4 className="text-xs font-bold font-mono truncate">{leftLabel}</h4>
            {(leftService || leftLevel) && (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-mono">
                {leftService && <span>{leftService}</span>}
                {leftService && leftLevel && <span>•</span>}
                {leftLevel && <span className="uppercase text-[10px]">{leftLevel}</span>}
              </div>
            )}
          </div>

          <div className="p-3 bg-muted/40 rounded-lg border border-border/70 space-y-1">
            <Badge variant="outline" className="text-[10px] font-mono">
              {rightIsCanonical ? "Event B (Right)" : "Row B (Right)"}
            </Badge>
            <h4 className="text-xs font-bold font-mono truncate">{rightLabel}</h4>
            {(rightService || rightLevel) && (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-mono">
                {rightService && <span>{rightService}</span>}
                {rightService && rightLevel && <span>•</span>}
                {rightLevel && <span className="uppercase text-[10px]">{rightLevel}</span>}
              </div>
            )}
          </div>
        </div>

        {/* Comparison Table */}
        <div className="space-y-4 pt-2">
          {/* Canonical / Row Fields */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {leftIsCanonical || rightIsCanonical ? "Canonical Attributes" : "Row Fields"}
            </span>
            <div className="border border-border/70 rounded-lg overflow-hidden divide-y divide-border/50">
              {allKeys
                .filter((k) => k !== "attrs" && k !== "process" && k !== "checkpoints")
                .map((key) => {
                  const leftVal = (left as Record<string, unknown>)[key];
                  const rightVal = (right as Record<string, unknown>)[key];
                  const isDiff = JSON.stringify(leftVal) !== JSON.stringify(rightVal);
                  if (onlyDifferences && !isDiff) return null;

                  return (
                    <div
                      key={key}
                      className={`grid grid-cols-12 text-xs p-2 items-center ${
                        isDiff ? "bg-amber-500/10 dark:bg-amber-500/15" : "bg-card"
                      }`}
                    >
                      <div className="col-span-3 font-mono font-medium text-muted-foreground truncate" title={key}>
                        {key}
                      </div>
                      <div className="col-span-4 font-mono truncate px-1 text-foreground" title={String(leftVal)}>
                        {leftVal !== undefined && leftVal !== null ? String(leftVal) : <span className="text-muted-foreground/40">—</span>}
                      </div>
                      <div className="col-span-1 text-center font-bold text-muted-foreground">
                        {isDiff ? <span className="text-amber-400">≠</span> : <span className="text-emerald-400">=</span>}
                      </div>
                      <div className="col-span-4 font-mono truncate px-1 text-foreground" title={String(rightVal)}>
                        {rightVal !== undefined && rightVal !== null ? String(rightVal) : <span className="text-muted-foreground/40">—</span>}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Custom Attrs */}
          {allAttrKeys.length > 0 && (
            <div className="space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Custom Attributes (attrs.*)
              </span>
              <div className="border border-border/70 rounded-lg overflow-hidden divide-y divide-border/50">
                {allAttrKeys.map((key) => {
                  const leftVal = leftAttrs[key];
                  const rightVal = rightAttrs[key];
                  const isDiff = JSON.stringify(leftVal) !== JSON.stringify(rightVal);

                  if (onlyDifferences && !isDiff) return null;

                  return (
                    <div
                      key={key}
                      className={`grid grid-cols-12 text-xs p-2 items-center ${
                        isDiff ? "bg-purple-500/10 dark:bg-purple-500/15" : "bg-card"
                      }`}
                    >
                      <div className="col-span-3 font-mono font-medium text-purple-400 truncate" title={`attrs.${key}`}>
                        attrs.{key}
                      </div>
                      <div className="col-span-4 font-mono truncate px-1 text-foreground" title={JSON.stringify(leftVal)}>
                        {leftVal !== undefined && leftVal !== null ? String(leftVal) : <span className="text-muted-foreground/40">—</span>}
                      </div>
                      <div className="col-span-1 text-center font-bold text-muted-foreground">
                        {isDiff ? <span className="text-purple-400">≠</span> : <span className="text-emerald-400">=</span>}
                      </div>
                      <div className="col-span-4 font-mono truncate px-1 text-foreground" title={JSON.stringify(rightVal)}>
                        {rightVal !== undefined && rightVal !== null ? String(rightVal) : <span className="text-muted-foreground/40">—</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
