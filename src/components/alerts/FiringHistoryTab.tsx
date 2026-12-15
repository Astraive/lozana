import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { BellOff, History, Link2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { AlertEvaluationRecord, MonitorState } from "@/types/alerts";

interface FiringHistoryTabProps {
  history: AlertEvaluationRecord[];
  cortexSynced: boolean;
  onSelectMonitorId: (monitorId: string) => void;
}

type HistoryFilter = "all" | "firing" | "resolved" | "error";

function stateBadgeStyle(state: MonitorState): string {
  switch (state) {
    case "firing":
    case "error":
      return "bg-destructive/15 text-destructive border-destructive/30";
    case "ok":
    case "resolved":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
    default:
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
  }
}

export function FiringHistoryTab({
  history,
  cortexSynced,
  onSelectMonitorId,
}: FiringHistoryTabProps) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<HistoryFilter>("all");

  const filtered = history.filter((item) => {
    if (filter === "all") return true;
    if (filter === "resolved") {
      return item.state === "resolved" || item.state === "ok";
    }
    return item.state === filter;
  });

  return (
    <section aria-label="Firing History" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            Firing &amp; State Transition History
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {cortexSynced
              ? "Server-side state transitions recorded by the Cortex alert engine."
              : "Connect Cortex to view persisted server-side alert transition history."}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {(["all", "firing", "resolved", "error"] as HistoryFilter[]).map(
            (key) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={filter === key ? "secondary" : "outline"}
                className="h-7 px-2.5 text-xs capitalize"
                onClick={() => setFilter(key)}
              >
                {key}
              </Button>
            ),
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-foreground">
              No state transitions recorded
            </p>
            <p className="text-xs text-muted-foreground">
              {cortexSynced
                ? "When monitors breach thresholds or recover, transitions will appear here in real time."
                : "Cortex is offline. Reconnect Cortex to sync server-side firing history."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground text-left">
                  <th className="py-2.5 px-4 font-medium">Monitor</th>
                  <th className="py-2.5 px-4 font-medium">Transition</th>
                  <th className="py-2.5 px-4 font-medium">Measured</th>
                  <th className="py-2.5 px-4 font-medium">Incident</th>
                  <th className="py-2.5 px-4 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filtered.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-muted/20 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onSelectMonitorId(item.monitorId)}
                        className="font-medium text-foreground hover:text-primary transition-colors text-left"
                      >
                        {item.monitorName}
                      </button>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <Badge
                          variant="outline"
                          className="text-[10px] uppercase px-1.5 py-0 h-4"
                        >
                          {item.severity}
                        </Badge>
                        {item.silenced && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-amber-500">
                            <BellOff className="h-2.5 w-2.5" />
                            Silenced
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium capitalize",
                          stateBadgeStyle(item.state),
                        )}
                      >
                        {item.previousState} &rarr; {item.state}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-foreground/90">
                      {item.error ? (
                        <span className="text-destructive">{item.error}</span>
                      ) : item.value !== null ? (
                        <span>
                          {item.value}{" "}
                          <span className="text-muted-foreground">
                            (threshold {item.threshold})
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {item.incidentId ? (
                        <button
                          type="button"
                          onClick={() => navigate("/incidents")}
                          className="inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
                        >
                          <Link2 className="h-3 w-3" />
                          {item.incidentId}
                        </button>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-muted-foreground whitespace-nowrap">
                      {new Date(item.evaluatedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
