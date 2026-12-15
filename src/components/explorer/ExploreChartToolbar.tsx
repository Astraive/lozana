import { AlertCircle } from "lucide-react";
import {
  getSeriesColor,
  MAX_CHART_SERIES,
  PIE_TOP_N_OPTIONS,
  type ExploreChartConfig,
  type ResultSchema,
} from "@/lib/explore-schema";

export type ActiveChartView = "timeseries" | "bar" | "pie";

interface ExploreChartToolbarProps {
  activeView: ActiveChartView;
  schema: ResultSchema;
  config: ExploreChartConfig;
  onChange: (next: ExploreChartConfig) => void;
  totalSeriesCount?: number;
  truncatedSeriesCount?: number;
  pieOtherCount?: number;
}

export function ExploreChartToolbar({
  activeView,
  schema,
  config,
  onChange,
  totalSeriesCount = 0,
  truncatedSeriesCount = 0,
  pieOtherCount = 0,
}: ExploreChartToolbarProps) {
  const toggleMetric = (view: "timeseries" | "bar", metric: string) => {
    const current = config[view].yFields;

    // When a Series grouping column is active on Time Series, switch cleanly to the clicked metric
    if (view === "timeseries" && config.timeseries.seriesField) {
      onChange({
        ...config,
        timeseries: {
          ...config.timeseries,
          yFields: [metric],
        },
      });
      return;
    }

    const exists = current.includes(metric);
    if (exists && current.length <= 1) {
      return;
    }

    const nextMetrics = exists
      ? current.filter((m) => m !== metric)
      : [...current, metric];

    onChange({
      ...config,
      [view]: {
        ...config[view],
        yFields: nextMetrics,
      },
    });
  };

  if (activeView === "timeseries") {
    const activeMetrics = config.timeseries.yFields;
    const seriesActive = Boolean(config.timeseries.seriesField);

    return (
      <div
        data-testid="explore-chart-toolbar"
        className="px-2.5 py-1.5 border-b border-border bg-muted/20 flex items-center gap-2.5 overflow-x-auto text-[11px] flex-shrink-0"
      >
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <label htmlFor="explore-ts-x-axis" className="text-muted-foreground font-medium">
            X-Axis
          </label>
          <select
            id="explore-ts-x-axis"
            aria-label="X-Axis"
            value={config.timeseries.xField}
            onChange={(e) =>
              onChange({
                ...config,
                timeseries: { ...config.timeseries, xField: e.target.value },
              })
            }
            className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary"
          >
            {schema.temporalColumns.map((col) => (
              <option key={col} value={col}>
                {col}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span className="text-muted-foreground font-medium">Metrics</span>
          <div className="flex items-center gap-1">
            {schema.numericColumns.map((metric) => {
              const activeIndex = activeMetrics.indexOf(metric);
              const isActive = activeIndex !== -1;
              const dotColor = isActive
                ? getSeriesColor(seriesActive ? 0 : activeIndex)
                : undefined;

              return (
                <button
                  key={metric}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => toggleMetric("timeseries", metric)}
                  className={`flex items-center gap-1 px-2 py-0.5 h-6 rounded-full border text-[11px] font-mono transition-colors whitespace-nowrap ${
                    isActive
                      ? "bg-card text-foreground border-primary/40 shadow-xs"
                      : "bg-transparent text-muted-foreground border-border/60 opacity-60 hover:opacity-100"
                  }`}
                  style={isActive && dotColor ? { borderColor: `${dotColor}66` } : undefined}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                    style={{
                      backgroundColor: dotColor ?? "var(--muted-foreground)",
                    }}
                  />
                  <span>{metric}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <label htmlFor="explore-ts-series" className="text-muted-foreground font-medium">
            Series
          </label>
          <select
            id="explore-ts-series"
            aria-label="Series"
            value={config.timeseries.seriesField}
            onChange={(e) => {
              const nextSeries = e.target.value;
              const nextYFields = nextSeries
                ? [config.timeseries.yFields[0] || schema.numericColumns[0]].filter(Boolean)
                : config.timeseries.yFields.length > 0
                  ? config.timeseries.yFields
                  : schema.numericColumns.slice(0, 5);
              onChange({
                ...config,
                timeseries: {
                  ...config.timeseries,
                  seriesField: nextSeries,
                  yFields: nextYFields,
                },
              });
            }}
            className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">None</option>
            {schema.categoricalColumns.map((col) => (
              <option key={col} value={col}>
                {col}
              </option>
            ))}
          </select>
        </div>

        {truncatedSeriesCount > 0 && (
          <div
            role="status"
            data-testid="series-overflow-notice"
            className="ml-auto flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[11px] whitespace-nowrap flex-shrink-0"
          >
            <AlertCircle className="h-3 w-3 flex-shrink-0" />
            <span>
              Showing top {MAX_CHART_SERIES} of {totalSeriesCount} series
            </span>
          </div>
        )}
      </div>
    );
  }

  if (activeView === "bar") {
    const activeMetrics = config.bar.yFields;

    return (
      <div
        data-testid="explore-chart-toolbar"
        className="px-2.5 py-1.5 border-b border-border bg-muted/20 flex items-center gap-2.5 overflow-x-auto text-[11px] flex-shrink-0"
      >
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <label htmlFor="explore-bar-x-axis" className="text-muted-foreground font-medium">
            X-Axis
          </label>
          <select
            id="explore-bar-x-axis"
            aria-label="X-Axis"
            value={config.bar.xField}
            onChange={(e) =>
              onChange({
                ...config,
                bar: { ...config.bar, xField: e.target.value },
              })
            }
            className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary"
          >
            {schema.categoricalColumns.map((col) => (
              <option key={col} value={col}>
                {col}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span className="text-muted-foreground font-medium">Metrics</span>
          <div className="flex items-center gap-1">
            {schema.numericColumns.map((metric) => {
              const activeIndex = activeMetrics.indexOf(metric);
              const isActive = activeIndex !== -1;
              const dotColor = isActive ? getSeriesColor(activeIndex) : undefined;

              return (
                <button
                  key={metric}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => toggleMetric("bar", metric)}
                  className={`flex items-center gap-1 px-2 py-0.5 h-6 rounded-full border text-[11px] font-mono transition-colors whitespace-nowrap ${
                    isActive
                      ? "bg-card text-foreground border-primary/40 shadow-xs"
                      : "bg-transparent text-muted-foreground border-border/60 opacity-60 hover:opacity-100"
                  }`}
                  style={isActive && dotColor ? { borderColor: `${dotColor}66` } : undefined}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                    style={{
                      backgroundColor: dotColor ?? "var(--muted-foreground)",
                    }}
                  />
                  <span>{metric}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Pie toolbar
  return (
    <div
      data-testid="explore-chart-toolbar"
      className="px-2.5 py-1.5 border-b border-border bg-muted/20 flex items-center gap-2.5 overflow-x-auto text-[11px] flex-shrink-0"
    >
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <label htmlFor="explore-pie-category" className="text-muted-foreground font-medium">
          Category
        </label>
        <select
          id="explore-pie-category"
          aria-label="Category"
          value={config.pie.categoryField}
          onChange={(e) =>
            onChange({
              ...config,
              pie: { ...config.pie, categoryField: e.target.value },
            })
          }
          className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary"
        >
          {schema.categoricalColumns.map((col) => (
            <option key={col} value={col}>
              {col}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className="text-muted-foreground font-medium">Metric</span>
        <div className="flex items-center gap-1">
          {schema.nonNegativeNumericColumns.map((metric) => {
            const isActive = config.pie.valueField === metric;
            const dotColor = isActive ? getSeriesColor(0) : undefined;
            return (
              <button
                key={metric}
                type="button"
                aria-pressed={isActive}
                onClick={() =>
                  onChange({
                    ...config,
                    pie: { ...config.pie, valueField: metric },
                  })
                }
                className={`flex items-center gap-1 px-2 py-0.5 h-6 rounded-full border text-[11px] font-mono transition-colors whitespace-nowrap ${
                  isActive
                    ? "bg-card text-foreground border-primary/40 shadow-xs"
                    : "bg-transparent text-muted-foreground border-border/60 opacity-60 hover:opacity-100"
                }`}
                style={isActive && dotColor ? { borderColor: `${dotColor}66` } : undefined}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                  style={{
                    backgroundColor: dotColor ?? "var(--muted-foreground)",
                  }}
                />
                <span>{metric}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-shrink-0">
        <label htmlFor="explore-pie-top-n" className="text-muted-foreground font-medium">
          Top
        </label>
        <select
          id="explore-pie-top-n"
          aria-label="Top categories"
          value={config.pie.topN}
          onChange={(e) =>
            onChange({
              ...config,
              pie: { ...config.pie, topN: Number(e.target.value) },
            })
          }
          className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-mono text-foreground focus:outline-none focus:border-primary"
        >
          {PIE_TOP_N_OPTIONS.map((n) => (
            <option key={n} value={n}>
              Top {n}
            </option>
          ))}
        </select>
      </div>

      {pieOtherCount > 0 && (
        <span className="ml-auto text-[11px] text-muted-foreground font-mono whitespace-nowrap flex-shrink-0">
          +{pieOtherCount} grouped in Other
        </span>
      )}
    </div>
  );
}
