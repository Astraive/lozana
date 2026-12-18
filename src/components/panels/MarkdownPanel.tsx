import { lazy, Suspense } from "react";
import { PanelWrapper } from "./PanelWrapper";
import type { Panel } from "@/types/dashboard";

const LazyMarkdownContent = lazy(() =>
  import("./markdown-content").then((mod) => ({ default: mod.MarkdownContent }))
);

function MarkdownContentFallback() {
  return (
    <div className="flex h-full min-h-[80px] items-center justify-center">
      <div className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
    </div>
  );
}

interface MarkdownPanelProps {
  panel: Panel;
  onEdit?: (panel: Panel) => void;
  onDelete?: (panelId: string) => void;
  onDuplicate?: (panelId: string) => void;
}

export function MarkdownPanel({ panel, onEdit, onDelete, onDuplicate }: MarkdownPanelProps) {
  const content = panel.content || panel.description || "### Dashboard Notes\n\nAdd documentation, runbook links, or triage instructions here.";

  return (
    <PanelWrapper panel={panel} onEdit={onEdit} onDelete={onDelete} onDuplicate={onDuplicate}>
      {() => (
        <div className="flex-1 overflow-y-auto p-2 text-xs space-y-2 leading-relaxed text-foreground/90">
          <div className="prose prose-invert max-w-none text-xs font-sans">
            <Suspense fallback={<MarkdownContentFallback />}>
              <LazyMarkdownContent content={content} />
            </Suspense>
          </div>
        </div>
      )}
    </PanelWrapper>
  );
}
