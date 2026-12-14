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
      className="rounded-lg bg-red-500/10 border border-red-500/30 overflow-hidden flex-shrink-0"
    >
      <div className="px-3.5 py-2 border-b border-red-500/20 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-red-400">
          <AlertTriangle className="h-3.5 w-3.5 text-red-400 shrink-0" />
          <span>
            {errorDisplay.title}
            {diagnostics.length > 0 ? ` (${diagnostics.length})` : ""}
          </span>
        </div>
        {hasJumpableDiagnostic && (
          <span className="text-[11px] text-red-300/70">Jump to error</span>
        )}
      </div>

      {resolvedItems.length > 0 ? (
        <div className="divide-y divide-red-500/15 max-h-40 overflow-y-auto">
          {resolvedItems.map(({ diagnostic, range }, index) => {
            const key = `${diagnostic.code ?? "diag"}-${index}`;
            const content = (
              <>
                {diagnostic.code && (
                  <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[11px] font-semibold shrink-0">
                    {diagnostic.code}
                  </span>
                )}
                {range && (
                  <span className="text-violet-400 underline decoration-violet-400/40 underline-offset-2 shrink-0">
                    Ln {range.startLineNumber}, Col {range.startColumn}
                  </span>
                )}
                <span className="text-red-200/90 break-words">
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
                  className="w-full text-left px-3.5 py-2 flex items-center gap-2.5 font-mono text-xs hover:bg-red-500/10 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-400"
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
            <p key={index} className="font-mono text-xs text-red-300">
              {message}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
