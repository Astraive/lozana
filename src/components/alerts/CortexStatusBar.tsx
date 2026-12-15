import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCortexUrl, testCortexConnection } from "@/lib/api/client";
import { cn } from "@/lib/utils";

export interface CortexHealthState {
  status: "checking" | "connected" | "offline";
  latencyMs?: number;
  error?: string;
}

interface CortexStatusBarProps {
  cortexUrl: string;
  onStatusChange?: (health: CortexHealthState) => void;
  /** When true, only renders the full banner when offline/checking (connected status is shown inline in the tab bar). */
  hideWhenConnected?: boolean;
}

export function CortexStatusBar({
  cortexUrl,
  onStatusChange,
  hideWhenConnected = false,
}: CortexStatusBarProps) {
  const navigate = useNavigate();
  const [health, setHealth] = useState<CortexHealthState>({ status: "checking" });
  const requestSeqRef = useRef(0);
  const onStatusChangeRef = useRef(onStatusChange);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  const applyHealth = useCallback((next: CortexHealthState) => {
    setHealth(next);
    onStatusChangeRef.current?.(next);
  }, []);

  const runProbe = useCallback(
    async (urlToProbe?: string) => {
      const seq = ++requestSeqRef.current;
      applyHealth({ status: "checking" });
      const result = await testCortexConnection(urlToProbe);
      if (seq !== requestSeqRef.current) return;

      if (result.ok) {
        applyHealth({
          status: "connected",
          latencyMs: result.latencyMs,
        });
      } else {
        applyHealth({
          status: "offline",
          latencyMs: result.latencyMs,
          error: result.error || "Connection failed",
        });
      }
    },
    [applyHealth],
  );

  useEffect(() => {
    let active = true;
    const seq = ++requestSeqRef.current;
    const resolvedUrl = cortexUrl || getCortexUrl();

    testCortexConnection(resolvedUrl).then((result) => {
      if (!active || seq !== requestSeqRef.current) return;
      if (result.ok) {
        applyHealth({ status: "connected", latencyMs: result.latencyMs });
      } else {
        applyHealth({
          status: "offline",
          latencyMs: result.latencyMs,
          error: result.error || "Connection failed",
        });
      }
    });

    return () => {
      active = false;
    };
  }, [cortexUrl, applyHealth]);

  const resolvedUrl = cortexUrl || getCortexUrl();
  const isChecking = health.status === "checking";
  const isConnected = health.status === "connected";

  if (hideWhenConnected && isConnected) {
    return null;
  }

  return (
    <section
      aria-label="Cortex status"
      className="bg-card border border-border rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
    >
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className={cn(
            "h-2 w-2 rounded-full shrink-0",
            isChecking && "bg-amber-400 animate-pulse",
            isConnected && "bg-emerald-400",
            health.status === "offline" && "bg-destructive",
          )}
        />
        <span className="text-sm font-medium text-foreground">
          {isChecking && "Checking Cortex connection..."}
          {isConnected && `Cortex Connected (${health.latencyMs ?? 0}ms)`}
          {health.status === "offline" && "Cortex Offline"}
        </span>
        <span className="text-xs text-muted-foreground">
          {isChecking && `Probing ${resolvedUrl}/healthz`}
          {isConnected &&
            "Server-side scheduled alerting, rolling-window evaluation, and channel routing are active on Cortex."}
          {health.status === "offline" &&
            `Server-side scheduling is unavailable (${resolvedUrl}${health.error ? ` — ${health.error}` : ""}). You can still run window-aware manual dry runs against Collector.`}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1.5 hover:text-foreground"
          onClick={() => {
            void runProbe(resolvedUrl);
          }}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isChecking && "animate-spin")} />
          Retry Check
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1.5 hover:text-foreground"
          onClick={() => navigate("/settings")}
        >
          <Settings className="h-3.5 w-3.5" />
          Open Settings
        </Button>
      </div>
    </section>
  );
}
