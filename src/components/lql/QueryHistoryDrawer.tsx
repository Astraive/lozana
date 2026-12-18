import { useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useQueryStore } from "@/stores/query.store";
import { History, Trash2, Search, Clock, CheckCircle2, XCircle } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

interface QueryHistoryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectQuery: (query: string, connection?: string) => void;
}

export function QueryHistoryDrawer({
  open,
  onOpenChange,
  onSelectQuery,
}: QueryHistoryDrawerProps) {
  const history = useQueryStore((s) => s.history);
  const clearHistory = useQueryStore((s) => s.clearHistory);
  const [search, setSearch] = useState("");

  const normalizedSearch = search.trim().toLowerCase();
  const filteredHistory = history.filter((h) => {
    if (!normalizedSearch) return true;
    const connectionLabel = (h.connection || "Primary connection").toLowerCase();
    return (
      h.query.toLowerCase().includes(normalizedSearch) ||
      connectionLabel.includes(normalizedSearch) ||
      (h.error ? h.error.toLowerCase().includes(normalizedSearch) : false)
    );
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader className="pb-3 pr-8">
          <div className="flex items-center justify-between">
            <SheetTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4 text-primary" />
              Query History
            </SheetTitle>
            {history.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearHistory}
                className="h-7 text-xs text-muted-foreground hover:text-destructive gap-1"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </Button>
            )}
          </div>
          <SheetDescription className="text-xs">
            Saved locally in this browser (up to 50 recent queries)
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 pt-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search history or connection..."
              className="pl-8 text-xs h-8"
            />
          </div>

          {filteredHistory.length === 0 ? (
            <div className="text-center py-12 text-xs text-muted-foreground">
              {history.length === 0
                ? "No queries recorded in history yet."
                : "No matching queries found."}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredHistory.map((item) => {
                const connectionLabel = item.connection || "Primary connection";
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      onSelectQuery(item.query, item.connection);
                      onOpenChange(false);
                    }}
                    className="border border-border/70 bg-card hover:bg-accent/40 rounded-lg p-3 cursor-pointer transition-all space-y-2 group"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {item.error ? (
                          <Badge variant="destructive" className="text-[10px] h-4 px-1.5 gap-0.5 shrink-0">
                            <XCircle className="h-2.5 w-2.5" />
                            Failed
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] h-4 px-1.5 gap-0.5 text-emerald-500 border-emerald-500/30 shrink-0">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            {item.rowCount} rows
                          </Badge>
                        )}
                        <span className="text-[10px] font-mono shrink-0">{item.durationMs}ms</span>
                      </div>

                      <Badge
                        variant="secondary"
                        className="text-[10px] h-4 px-2 font-normal max-w-[140px] truncate"
                        title={connectionLabel}
                      >
                        {connectionLabel}
                      </Badge>
                    </div>

                    <div className="bg-muted/40 p-2 rounded text-[11px] font-mono text-foreground overflow-x-auto group-hover:border group-hover:border-primary/30 transition-colors">
                      <code>{item.query}</code>
                    </div>

                    {item.error && (
                      <div
                        role="alert"
                        className="px-2.5 py-1.5 rounded bg-destructive/10 border border-destructive/30 text-[11px] text-destructive dark:text-rose-300 break-words"
                      >
                        {item.error}
                      </div>
                    )}

                    <div className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                      <Clock className="h-2.5 w-2.5" />
                      {formatDistanceToNow(new Date(item.executedAt), { addSuffix: true })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
