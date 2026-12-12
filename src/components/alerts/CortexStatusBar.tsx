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
}

export function CortexStatusBar({ cortexUrl }: CortexStatusBarProps) {
  const navigate = useNavigate();
  const [health, setHealth] = useState<CortexHealthState>({ status: "checking" });
  const requestSeqRef = useRef(0);

  const runProbe = useCallback(async (urlToProbe?: string) => {
    const seq = ++requestSeqRef.current;
    setHealth({ status: "checking" });
    const result = await testCortexConnection(urlToProbe);
    if (seq !== requestSeqRef.current) return;

    if (result.ok) {
      setHealth({
        status: "connected",
        latencyMs: result.latencyMs,
      });
    } else {
      setHealth({
        status: "offline",
        latencyMs: result.latencyMs,
        error: result.error || "Connection failed",
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    const seq = ++requestSeqRef.current;
    const resolvedUrl = cortexUrl || getCortexUrl();

    testCortexConnection(resolvedUrl).then((result) => {
      if (!active || seq !== requestSeqRef.current) return;
      if (result.ok) {
        setHealth({ status: "connected", latencyMs: result.latencyMs });
      } else {
        setHealth({
          status: "offline",
          latencyMs: result.latencyMs,
          error: result.error || "Connection failed",
        });
      }
    });

    return () => {
      active = false;
    };
  }, [cortexUrl]);

  const resolvedUrl = cortexUrl || getCortexUrl();
  const isChecking = health.status === "checking";
  const isConnected = health.status === "connected";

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
            "Server-side scheduled alerting is not yet enabled on this Cortex build. Rules evaluate locally in this browser session."}
          {health.status === "offline" &&
            `Unable to reach ${resolvedUrl}${health.error ? ` (${health.error})` : ""}. Configure Cortex in Settings or test rules locally against Collector.`}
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
