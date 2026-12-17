import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Copy,
  Check,
  BrainCircuit,
  AlertTriangle,
  Search,
  ChevronLeft,
  ChevronRight,
  Link2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { TraceSpan } from "@/lib/traces/trace-builder";
import { isErrorSpan } from "@/lib/traces/waterfall-utils";

export interface SpanDetailPanelProps {
  span: TraceSpan | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReconstructCortex?: (traceId: string) => void;
  mode?: "docked" | "drawer";
  onPreviousSpan?: () => void;
  onNextSpan?: () => void;
  hasPreviousSpan?: boolean;
  hasNextSpan?: boolean;
  spanPositionLabel?: string;
  shareUrl?: string;
}

export function buildSpanDeepLink(
  span: Pick<TraceSpan, "trace_id" | "span_id" | "id">,
  currentHref?: string
): string {
  const href =
    currentHref ??
    (typeof window !== "undefined" ? window.location.href : "http://localhost/traces");
  try {
    const url = new URL(href);
    url.searchParams.set("trace_id", span.trace_id);
    url.searchParams.set("span_id", span.span_id || span.id);
    return url.toString();
  } catch {
    const params = new URLSearchParams();
    params.set("trace_id", span.trace_id);
    params.set("span_id", span.span_id || span.id);
    return `/traces?${params.toString()}`;
  }
}

type ClipboardWriter = {
  writeText?: (text: string) => Promise<void>;
};

interface CopyClipboardOptions {
  clipboard?: ClipboardWriter;
  onSuccess: () => void;
  onError: () => void;
}

/**
 * Writes `text` to the clipboard and reports the outcome via callbacks.
 * Exported for regression testing: it guards a missing clipboard API, awaits
 * the write, and only reports success when the write actually resolved.
 */
export async function copySpanText(
  text: string,
  { clipboard, onSuccess, onError }: CopyClipboardOptions
): Promise<boolean> {
  const writer =
    clipboard ??
    (typeof navigator !== "undefined" ? navigator.clipboard : undefined);

  try {
    if (!writer?.writeText) {
      onError();
      return false;
    }
    await writer.writeText(text);
    onSuccess();
    return true;
  } catch {
    onError();
    return false;
  }
}

export function SpanDetailPanel({
  span,
  open,
  onOpenChange,
  onReconstructCortex,
  mode = "drawer",
  onPreviousSpan,
  onNextSpan,
  hasPreviousSpan = false,
  hasNextSpan = false,
  spanPositionLabel,
  shareUrl,
}: SpanDetailPanelProps) {
  // Keep copiedKey as the first useState hook for timer regression test compatibility.
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [attrSearch, setAttrSearch] = useState("");
  const hasError = span ? isErrorSpan(span) : false;
  const [activeTab, setActiveTab] = useState<string>(hasError ? "errors" : "overview");
  const [lastSpanId, setLastSpanId] = useState<string | null>(span?.id ?? null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if ((span?.id ?? null) !== lastSpanId) {
    setLastSpanId(span?.id ?? null);
    setActiveTab(hasError ? "errors" : "overview");
    setAttrSearch("");
  }

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  const formattedAttrs = useMemo(() => {
    const attrs = span?.attrs;
    if (!attrs) return [];
    return Object.entries(attrs).map(([key, value]) => {
      const displayValue =
        typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
      return {
        key,
        displayValue,
        searchKey: key.toLowerCase(),
        searchValue: displayValue.toLowerCase(),
      };
    });
  }, [span?.attrs]);

  const filteredAttrs = useMemo(() => {
    const query = attrSearch.toLowerCase();
    if (!query) return formattedAttrs;
    return formattedAttrs.filter(
      (entry) => entry.searchKey.includes(query) || entry.searchValue.includes(query)
    );
  }, [formattedAttrs, attrSearch]);

  if (!span || !open) return null;

  const handleCopy = async (text: string, key: string, successMessage = "Copied to clipboard") => {
    await copySpanText(text, {
      onSuccess: () => {
        setCopiedKey(key);
        toast.success(successMessage);

        if (copyResetTimerRef.current !== null) {
          clearTimeout(copyResetTimerRef.current);
        }
        copyResetTimerRef.current = setTimeout(() => {
          copyResetTimerRef.current = null;
          setCopiedKey(null);
        }, 1500);
      },
      onError: () => {
        toast.error("Failed to copy to clipboard");
      },
    });
  };

  const checkpoints = span.checkpoints || [];
  const processSteps = span.processes ?? span.process ?? [];
  const errorType = span.error?.type ?? span.error_type;
  const errorMessage = span.error?.message ?? span.error_message;
  const errorStack = span.error?.stack ?? span.error_stack;

  const panelBody = (
    <div
      className="flex flex-col h-full bg-card text-foreground overflow-hidden"
      data-testid="span-detail-panel"
      data-inspector-mode={mode}
    >
      {/* Header */}
      <div
        className={`p-4 ${mode === "drawer" ? "pr-12 " : ""}border-b border-border bg-card/90 space-y-3 shrink-0`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1.5">
            {mode === "drawer" ? (
              <SheetTitle
                className="text-sm font-bold font-mono text-foreground truncate normal-case tracking-normal"
                title={span.name}
              >
                {span.name}
              </SheetTitle>
            ) : (
              <h2
                className="text-sm font-bold font-mono text-foreground truncate"
                title={span.name}
              >
                {span.name}
              </h2>
            )}

            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge
                variant="outline"
                className="font-mono text-[11px]"
                style={{ borderColor: span.service_color, color: span.service_color }}
              >
                {span.service}
              </Badge>
              <Badge
                variant="outline"
                className="font-mono text-[11px] text-emerald-400 border-emerald-500/30"
              >
                {span.duration_ms.toFixed(1)}ms
              </Badge>
              {span.status_code && (
                <Badge
                  variant="secondary"
                  className={`font-mono text-[11px] ${
                    span.status_code >= 500
                      ? "text-red-300 bg-red-500/15 border border-red-500/30"
                      : span.status_code >= 400
                      ? "text-amber-300 bg-amber-500/15 border border-amber-500/30"
                      : ""
                  }`}
                >
                  HTTP {span.status_code}
                </Badge>
              )}
              {hasError && (
                <Badge variant="destructive" className="font-mono text-[11px]">
                  Error
                </Badge>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground font-mono truncate">
              Offset: +{span.start_offset_ms}ms • Timestamp: {span.timestamp}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onPreviousSpan}
              disabled={!hasPreviousSpan || !onPreviousSpan}
              aria-label="Previous span"
              title="Previous span (k)"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>

            {spanPositionLabel && (
              <span
                className="text-[11px] font-mono text-muted-foreground px-1 tabular-nums"
                data-testid="span-position-label"
              >
                {spanPositionLabel}
              </span>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onNextSpan}
              disabled={!hasNextSpan || !onNextSpan}
              aria-label="Next span"
              title="Next span (j)"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                handleCopy(
                  shareUrl || buildSpanDeepLink(span),
                  "link",
                  "Span link copied to clipboard"
                )
              }
              className="h-7 text-xs gap-1 ml-1 bg-primary/15 text-primary border-primary/30 hover:bg-primary/25"
              title="Copy deep link to this span"
            >
              {copiedKey === "link" ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Link2 className="h-3 w-3" />
              )}
              {copiedKey === "link" ? "Copied" : "Copy Link"}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleCopy(JSON.stringify(span.rawEvent || span, null, 2), "json")}
              className="h-7 text-xs gap-1 font-mono"
              title="Copy Span JSON"
            >
              {copiedKey === "json" ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              JSON
            </Button>

            {mode === "docked" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onOpenChange(false)}
                aria-label="Close inspector"
                title="Close inspector (Esc)"
                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {onReconstructCortex && (
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => {
              onReconstructCortex(span.trace_id);
              onOpenChange(false);
            }}
            className="w-full h-8 text-xs gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <BrainCircuit className="h-3.5 w-3.5" />
            Reconstruct Trace in Cortex RCA
          </Button>
        )}
      </div>

      {/* Tab Content */}
      <div className="p-4 flex-1 overflow-y-auto min-h-0">
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="w-full space-y-4"
        >
          <TabsList className="flex items-center justify-between w-full bg-background/70 gap-1">
            <TabsTrigger value="overview" className="text-[11px] px-2 flex-1">
              Overview
            </TabsTrigger>
            <TabsTrigger value="checkpoints" className="text-[11px] px-2 shrink-0">
              Checkpoints ({checkpoints.length})
            </TabsTrigger>
            <TabsTrigger value="process" className="text-[11px] px-2 shrink-0">
              Steps ({processSteps.length})
            </TabsTrigger>
            <TabsTrigger value="attributes" className="text-[11px] px-2 shrink-0">
              Attrs ({formattedAttrs.length})
            </TabsTrigger>
            <TabsTrigger
              value="errors"
              className={`text-[11px] px-2 shrink-0 ${
                hasError ? "text-red-400 data-[active]:text-red-400" : ""
              }`}
              disabled={!hasError}
            >
              Error
            </TabsTrigger>
          </TabsList>

          {/* Overview */}
          <TabsContent value="overview" className="space-y-3 pt-1">
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { label: "Span ID", val: span.span_id },
                { label: "Parent Span ID", val: span.parent_span_id || "None (Root)" },
                { label: "Trace ID", val: span.trace_id },
                { label: "Service", val: span.service },
                { label: "HTTP Route", val: span.route || "—" },
                { label: "HTTP Method", val: span.method || "—" },
                { label: "Kind", val: span.kind },
                { label: "Outcome", val: span.outcome },
              ].map(({ label, val }) => (
                <div
                  key={label}
                  className="bg-background/60 border border-border/70 p-2.5 rounded-lg space-y-0.5"
                >
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider block">
                    {label}
                  </span>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs truncate" title={val}>
                      {val}
                    </span>
                    {val && val !== "None (Root)" && val !== "—" && (
                      <button
                        type="button"
                        onClick={() => handleCopy(val, label)}
                        aria-label={`Copy ${label}`}
                        className="text-muted-foreground hover:text-foreground p-0.5 shrink-0"
                      >
                        {copiedKey === label ? (
                          <Check className="h-3 w-3 text-emerald-500" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          {/* Checkpoints */}
          <TabsContent value="checkpoints" className="space-y-3 pt-1">
            {checkpoints.length === 0 ? (
              <div className="text-center py-10 text-xs text-muted-foreground">
                No intra-span checkpoints for this span.
              </div>
            ) : (
              <div className="space-y-2">
                {checkpoints.map((cp, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2.5 rounded bg-background/60 border border-border/60 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-2 w-2 rounded-full bg-primary shrink-0" />
                      <span className="font-mono font-semibold truncate">{cp.name}</span>
                    </div>
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] text-emerald-400 shrink-0"
                    >
                      +{cp.at_ms}ms
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* Process Steps */}
          <TabsContent value="process" className="space-y-3 pt-1">
            {processSteps.length === 0 ? (
              <div className="text-center py-10 text-xs text-muted-foreground">
                No process steps recorded for this span.
              </div>
            ) : (
              <div className="space-y-2">
                {processSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded bg-background/60 border border-border/60 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold truncate">
                        Step {step.step || idx + 1}: {step.name}
                      </span>
                      <Badge variant="secondary" className="text-[10px] font-mono shrink-0">
                        {String(step.outcome ?? step.status ?? step.status_code ?? "ok")}
                      </Badge>
                    </div>
                    {step.duration_ms !== undefined && (
                      <span className="text-[11px] text-muted-foreground font-mono">
                        Duration: {step.duration_ms}ms
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* Attributes */}
          <TabsContent value="attributes" className="space-y-3 pt-1">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={attrSearch}
                onChange={(e) => setAttrSearch(e.target.value)}
                placeholder="Search span attributes..."
                className="pl-8 text-xs h-8"
              />
            </div>

            {filteredAttrs.length === 0 ? (
              <div className="text-center py-10 text-xs text-muted-foreground">
                No custom attributes found.
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredAttrs.map(({ key, displayValue }) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 p-2 rounded bg-background/60 border border-border/60 text-xs"
                  >
                    <span className="font-mono font-semibold text-primary truncate max-w-[150px]">
                      {key}
                    </span>
                    <span
                      className="font-mono text-muted-foreground truncate max-w-[220px]"
                      title={displayValue}
                    >
                      {displayValue}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* Error & Stack */}
          <TabsContent value="errors" className="space-y-3 pt-1">
            <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <span className="font-mono font-bold text-xs text-red-300 block">
                  {errorType || "Span Error"}
                </span>
                <p className="text-xs text-foreground/90 font-mono break-words">
                  {errorMessage ||
                    "Execution error encountered during span execution"}
                </p>
              </div>
            </div>

            {errorStack && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="uppercase tracking-wider font-semibold">
                    Stack Trace
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(errorStack || "", "stack")}
                    className="font-mono text-muted-foreground hover:text-foreground flex items-center gap-1"
                  >
                    {copiedKey === "stack" ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-background text-[11px] font-mono overflow-x-auto text-red-300/95 border border-border/70 leading-relaxed">
                  {errorStack}
                </pre>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );

  if (mode === "drawer") {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto p-0 flex flex-col">
          {panelBody}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      aria-label="Span detail inspector"
      className="h-full w-full flex flex-col border border-border rounded-lg overflow-hidden bg-card shadow-sm"
    >
      {panelBody}
    </aside>
  );
}
