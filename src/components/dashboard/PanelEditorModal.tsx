import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";
import { LqlCodeEditor } from "@/components/lql/LqlCodeEditor";
import { PanelRenderer } from "@/components/panels/PanelRenderer";
import type { Panel, PanelType } from "@/types/dashboard";
import {
  Sparkles,
  LayoutGrid,
  Save,
  LineChart,
  BarChart2,
  PieChart,
  Activity,
  Table as TableIcon,
  BookOpen,
  FileText,
  Zap,
  Play,
} from "lucide-react";

interface PanelEditorModalProps {
  panel: Panel | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (updatedPanel: Panel) => void;
}

const PREVIEW_DEBOUNCE_MS = 500;
const GRID_WIDTH_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const GRID_HEIGHT_PRESETS = [
  { value: 3, label: "Small (3)" },
  { value: 4, label: "Medium (4)" },
  { value: 6, label: "Large (6)" },
  { value: 8, label: "Extra Large (8)" },
] as const;

const PANEL_TYPES: { type: PanelType; label: string; icon: typeof LineChart }[] = [
  { type: "timeseries", label: "Time Series", icon: LineChart },
  { type: "stat", label: "Stat / KPI", icon: Zap },
  { type: "bar", label: "Bar Chart", icon: BarChart2 },
  { type: "pie", label: "Donut / Pie", icon: PieChart },
  { type: "heatmap", label: "Heatmap", icon: Activity },
  { type: "gauge", label: "Gauge", icon: Activity },
  { type: "table", label: "Data Table", icon: TableIcon },
  { type: "logstream", label: "Live Tail", icon: FileText },
  { type: "tracelist", label: "Trace List", icon: LayoutGrid },
  { type: "markdown", label: "Markdown", icon: BookOpen },
];

const EMPTY_CUSTOM_ATTRIBUTES: readonly string[] = [];

function PanelEditorForm({ panel, open, onOpenChange, onSave }: PanelEditorModalProps) {
  const rawQueryScopeRevision = useAppStore((state) => state.queryScopeRevision);
  const queryScopeRevision =
    typeof rawQueryScopeRevision === "number" ? rawQueryScopeRevision : 0;
  const discoveredAttributes = useQueryStore((state) =>
    state.discoveredAttributesRevision === queryScopeRevision
      ? state.discoveredAttributes
      : EMPTY_CUSTOM_ATTRIBUTES
  );
  const getCustomAttributes = useCallback(() => {
    const currentRevision =
      typeof useAppStore.getState === "function"
        ? useAppStore.getState().queryScopeRevision
        : queryScopeRevision;
    if (currentRevision !== queryScopeRevision) {
      return [];
    }
    return [...discoveredAttributes];
  }, [discoveredAttributes, queryScopeRevision]);
  const vizTypeLabelId = useId();
  const initialQuery = panel?.query || "from events | limit 100";
  const [title, setTitle] = useState(panel?.title || "New Panel");
  const [description, setDescription] = useState(panel?.description || "");
  const [type, setType] = useState<PanelType>(panel?.type || "timeseries");
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [content, setContent] = useState(panel?.content || "");
  const [gridWidth, setGridWidth] = useState<number>(panel?.position?.w ?? 6);
  const [gridHeight, setGridHeight] = useState<number>(panel?.position?.h ?? 4);
  const [unit, setUnit] = useState<string>(panel?.visualization?.unit || "none");
  const [color, setColor] = useState<string>(panel?.visualization?.color || "#3b82f6");
  const [chartType, setChartType] = useState<"line" | "area">(
    panel?.visualization?.chartType === "line" ? "line" : "area"
  );
  const [sparkline, setSparkline] = useState<boolean>(Boolean(panel?.visualization?.sparkline));

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryRef = useRef(query);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const handleQueryChange = (nextQuery: string) => {
    queryRef.current = nextQuery;
    setQuery(nextQuery);
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setDebouncedQuery(nextQuery);
    }, PREVIEW_DEBOUNCE_MS);
  };

  const handleRunPreview = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setDebouncedQuery(queryRef.current);
  };

  const handleSave = () => {
    if (!panel) return;
    const updated: Panel = {
      ...panel,
      title,
      description,
      type,
      query,
      content,
      position: {
        ...panel.position,
        w: gridWidth,
        h: gridHeight,
      },
      visualization: {
        ...panel.visualization,
        unit: unit === "none" ? undefined : (unit as NonNullable<Panel["visualization"]>["unit"]),
        color,
        chartType,
        sparkline,
      },
    };
    onSave(updated);
    onOpenChange(false);
  };

  const previewPanel: Panel = {
    id: panel?.id || "preview",
    title,
    description,
    type,
    query: debouncedQuery,
    content,
    position: { x: 0, y: 0, w: 12, h: 6 },
    visualization: {
      ...panel?.visualization,
      unit: unit === "none" ? undefined : (unit as NonNullable<Panel["visualization"]>["unit"]),
      color,
      chartType,
      sparkline,
    },
  };

  const hasCustomHeight = !GRID_HEIGHT_PRESETS.some((preset) => preset.value === gridHeight);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full max-w-5xl max-h-[90vh] overflow-y-auto flex flex-col p-0">
        <DialogHeader className="p-4 pb-2 border-b border-border">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              Edit Dashboard Panel
            </DialogTitle>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} className="text-xs">
                Cancel
              </Button>
              <Button size="sm" onClick={handleSave} className="gap-1.5 text-xs">
                <Save className="h-3.5 w-3.5" />
                Apply Changes
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 p-4 flex-1">
          {/* Left Column: Visual Settings */}
          <div className="md:col-span-5 space-y-4 border-r border-border/70 pr-4">
            <FormField
              label="Panel Title"
              labelClassName="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
            >
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Ingest Rate by Service"
                className="text-xs"
              />
            </FormField>

            <FormField
              label="Description / Subtitle"
              labelClassName="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
            >
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description"
                className="text-xs"
              />
            </FormField>

            {/* Panel Type Selector */}
            <div className="space-y-1.5">
              <span
                id={vizTypeLabelId}
                className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block"
              >
                Visualization Type
              </span>
              <div role="group" aria-labelledby={vizTypeLabelId} className="grid grid-cols-2 gap-1.5">
                {PANEL_TYPES.map(({ type: pType, label, icon: Icon }) => (
                  <ToggleButton
                    key={pType}
                    pressed={type === pType}
                    variant="ghost"
                    size="sm"
                    onClick={() => setType(pType)}
                    className={`h-auto justify-start flex items-center gap-2 p-2 rounded-md border text-xs text-left transition-colors ${
                      type === pType
                        ? "bg-primary/15 border-primary text-foreground font-semibold hover:bg-primary/20"
                        : "bg-card border-border/60 text-muted-foreground hover:bg-muted/40"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 flex-shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate">{label}</span>
                  </ToggleButton>
                ))}
              </div>
            </div>

            {/* Layout & Visualization Options */}
            <div className="space-y-3 pt-2 border-t border-border/60">
              <div className="grid grid-cols-2 gap-2">
                <FormField label="Grid Width" className="space-y-1">
                  {({ id }) => (
                    <Select
                      id={id}
                      aria-label="Grid Width"
                      value={gridWidth}
                      onChange={(e) => setGridWidth(Number(e.target.value))}
                      className="w-full h-8 rounded bg-background border border-input px-2 text-xs"
                    >
                      {GRID_WIDTH_OPTIONS.map((w) => (
                        <option key={w} value={w}>
                          {w} {w === 1 ? "column" : "columns"}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>

                <FormField label="Grid Height" className="space-y-1">
                  {({ id }) => (
                    <Select
                      id={id}
                      aria-label="Grid Height"
                      value={gridHeight}
                      onChange={(e) => setGridHeight(Number(e.target.value))}
                      className="w-full h-8 rounded bg-background border border-input px-2 text-xs"
                    >
                      {hasCustomHeight && (
                        <option value={gridHeight}>Current ({gridHeight})</option>
                      )}
                      {GRID_HEIGHT_PRESETS.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <FormField label="Unit" className="space-y-1">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      className="w-full h-8 rounded bg-background border border-input px-2 text-xs"
                    >
                      <option value="none">None</option>
                      <option value="count">Count</option>
                      <option value="ms">Milliseconds (ms)</option>
                      <option value="s">Seconds (s)</option>
                      <option value="bytes">Bytes</option>
                      <option value="percent">Percent (%)</option>
                      <option value="req/s">Requests/sec</option>
                    </Select>
                  )}
                </FormField>

                <FormField label="Color Palette" className="space-y-1">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      className="w-full h-8 rounded bg-background border border-input px-2 text-xs"
                    >
                      <option value="#3b82f6">Blue (Default)</option>
                      <option value="#10b981">Green (Health)</option>
                      <option value="#ef4444">Red (Errors)</option>
                      <option value="#f59e0b">Amber (Latency)</option>
                      <option value="#8b5cf6">Purple (Cortex)</option>
                      <option value="#ec4899">Pink</option>
                    </Select>
                  )}
                </FormField>
              </div>

              {type === "timeseries" && (
                <fieldset className="flex items-center gap-4 text-xs pt-1">
                  <legend className="sr-only">Chart style</legend>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="chartType"
                      checked={chartType === "area"}
                      onChange={() => setChartType("area")}
                      className="text-primary"
                    />
                    Area Chart
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="chartType"
                      checked={chartType === "line"}
                      onChange={() => setChartType("line")}
                      className="text-primary"
                    />
                    Line Chart
                  </label>
                </fieldset>
              )}

              {type === "stat" && (
                <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={sparkline}
                    onChange={(e) => setSparkline(e.target.checked)}
                    className="rounded text-primary"
                  />
                  Show Sparkline Trend
                </label>
              )}
            </div>
          </div>

          {/* Right Column: Query Editor / Markdown Body & Live Preview */}
          <div className="md:col-span-7 space-y-3 flex flex-col">
            {type === "markdown" ? (
              <FormField
                label="Markdown Content"
                className="space-y-1"
                labelClassName="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
              >
                <textarea
                  data-testid="markdown-content-editor"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write markdown to document this dashboard..."
                  className="h-64 w-full resize-y rounded border border-border/80 bg-background p-2 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </FormField>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    LQL Query
                  </span>
                  <div className="flex items-center gap-2">
                    {query !== debouncedQuery && (
                      <span className="text-[10px] text-muted-foreground">
                        Preview pending...
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleRunPreview}
                      title="Run Preview (Ctrl/Cmd+Enter)"
                      className="h-6 px-2 text-[11px] gap-1"
                    >
                      <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                      Run Preview
                    </Button>
                  </div>
                </div>
                <div
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleRunPreview();
                    }
                  }}
                >
                  <LqlCodeEditor
                    value={query}
                    onChange={handleQueryChange}
                    ariaLabel="Panel LQL query editor"
                    editorClassName="h-32"
                    onExecute={handleRunPreview}
                    customAttributes={discoveredAttributes}
                    getCustomAttributes={getCustomAttributes}
                    options={{
                      fontSize: 12,
                      padding: { top: 4, bottom: 4 },
                    }}
                  />
                </div>
              </div>
            )}

            {/* Live Panel Preview Box */}
            <div className="flex-1 flex flex-col space-y-1">
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">
                Live Preview
              </span>
              <div className="h-56 border border-border/80 rounded-lg overflow-hidden bg-card/50">
                <PanelRenderer panel={previewPanel} />
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PanelEditorModal(props: PanelEditorModalProps) {
  return <PanelEditorForm key={JSON.stringify(props.panel)} {...props} />;
}
