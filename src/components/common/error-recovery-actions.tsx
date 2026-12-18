import { Link, useInRouterContext } from "react-router-dom";
import { cn } from "@/lib/utils";

interface ErrorRecoveryActionsProps {
  onRetry: () => void;
  className?: string;
}

export function ErrorRecoveryActions({ onRetry, className }: ErrorRecoveryActionsProps) {
  const inRouter = useInRouterContext();
  const settingsClassName =
    "inline-flex items-center justify-center rounded-md px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className={cn("flex items-center gap-2 shrink-0", className)}>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center justify-center rounded-md border border-border bg-background/80 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
      >
        Retry
      </button>
      {inRouter ? (
        <Link to="/settings" className={settingsClassName}>
          Open Settings
        </Link>
      ) : (
        <a href="/settings" className={settingsClassName}>
          Open Settings
        </a>
      )}
    </div>
  );
}
