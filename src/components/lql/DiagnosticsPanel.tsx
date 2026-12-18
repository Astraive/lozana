import { AlertTriangle } from "lucide-react";
import type { QueryErrorDisplay } from "@/lib/page-logic";
import {
  diagnosticPrimaryRange,
  type LqlMonacoRange,
} from "@/lib/lql/diagnostics";

interface DiagnosticsPanelProps {
  errorDisplay: QueryErrorDisplay;
  sourceQuery: string;
  byteOffsetDelta?: number;
  onJumpToRange?: (range: LqlMonacoRange) => void;
}

export function DiagnosticsPanel({
  errorDisplay,
  sourceQuery,
  byteOffsetDelta = 0,
  onJumpToRange,
}: DiagnosticsPanelProps) {
  const diagnostics = errorDisplay.diagnostics ?? [];
  const resolvedItems = diagnostics.map((diagnostic) => ({
    diagnostic,
    range: diagnosticPrimaryRange(sourceQuery, diagnostic, byteOffsetDelta),
  }));
  const hasJumpableDiagnostic = resolvedItems.some((item) => item.range !== null);

  return (
    <section
      role="alert"
      aria-label={errorDisplay.title}
      className="rounded-lg bg-status-error-surface border border-status-error-border overflow-hidden flex-shrink-0"
    >
      <div className="px-3.5 py-2 border-b border-status-error-border/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-status-error">
          <AlertTriangle className="h-3.5 w-3.5 text-status-error shrink-0" />
          <span>
            {errorDisplay.title}
            {diagnostics.length > 0 ? ` (${diagnostics.length})` : ""}
          </span>
        </div>
        {hasJumpableDiagnostic && (
          <span className="text-[11px] text-muted-foreground">Jump to error</span>
        )}
      </div>

      {resolvedItems.length > 0 ? (
        <div className="divide-y divide-status-error-border/30 max-h-40 overflow-y-auto">
          {resolvedItems.map(({ diagnostic, range }, index) => {
            const key = `${diagnostic.code ?? "diag"}-${index}`;
            const content = (
              <>
                {diagnostic.code && (
                  <span className="px-1.5 py-0.5 rounded bg-status-error-surface text-status-error border border-status-error-border text-[11px] font-semibold shrink-0">
                    {diagnostic.code}
                  </span>
                )}
                {range && (
                  <span className="text-status-accent underline decoration-status-accent/40 underline-offset-2 shrink-0">
                    Ln {range.startLineNumber}, Col {range.startColumn}
                  </span>
                )}
                <span className="text-foreground break-words">
                  {diagnostic.message}
                </span>
              </>
            );

            if (range && onJumpToRange) {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onJumpToRange(range)}
                  className="w-full text-left px-3.5 py-2 flex items-center gap-2.5 font-mono text-xs hover:bg-status-error-surface/80 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-status-error"
                >
                  {content}
                </button>
              );
            }

            return (
              <div
                key={key}
                className="px-3.5 py-2 flex items-center gap-2.5 font-mono text-xs"
              >
                {content}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="px-3.5 py-2 space-y-1">
          {errorDisplay.messages.map((message, index) => (
            <p key={index} className="font-mono text-xs text-status-error">
              {message}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
