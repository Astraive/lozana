import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { FormField } from "@/components/ui/form-field";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LQL_CANONICAL_FIELDS } from "@/lib/lql/monaco-lql";
import { splitTopLevelByDelimiter } from "@/lib/lql/scanner";
import {
  buildVisualLql,
  isLqlIdentifier,
  parseVisualLql,
  type VisualQueryAggregate,
  type VisualQueryFilter,
  type VisualQueryState,
} from "@/lib/lql/query-contract";
import {
  Plus,
  Trash2,
  Play,
  Layers,
  Filter,
  BarChart3,
  ArrowUpDown,
  Hash,
  Sparkles,
  AlertTriangle,
} from "lucide-react";

// This check is intentionally conservative: it only normalizes pipe spacing
// and the grammar's equivalent limit/take spelling, not arbitrary LQL syntax.
function sameVisualPipeline(original: string, rebuilt: string): boolean {
  const stages = (query: string) => splitTopLevelByDelimiter(query, "|")
    .map((stage) => stage.trim().replace(/^limit\b/i, "take"));
  return JSON.stringify(stages(original)) === JSON.stringify(stages(rebuilt));
}

const VISUAL_NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const isNumericFilter = (filter: VisualQueryFilter) =>
  filter.operator !== "contains" && !filter.quoted && VISUAL_NUMBER.test(filter.value.trim());

const LQL_MAX_INTEGER_MAGNITUDE = "9223372036854775807";

function isSupportedVisualNumber(value: string): boolean {
  const literal = value.trim();
  // The LQL lexer requires a leading digit and reads '-' as a unary operator.
  if (!/^-?\d+(?:\.\d*)?$/.test(literal)) return false;
  if (literal.includes(".")) {
    // Decimal syntax is parsed as IEEE-754 by LQL. Check the domain without
    // changing the emitted text, and reject overflow or a nonzero value lost to zero.
    const parsed = Number(literal);
    return Number.isFinite(parsed) && (parsed !== 0 || !/[1-9]/.test(literal));
  }

  const magnitude = literal.replace(/^-/, "").replace(/^0+(?=\d)/, "");
  // The positive magnitude must fit i64, even for a negative literal. Do not
  // round integers to a JavaScript number to check this boundary.
  return magnitude.length < LQL_MAX_INTEGER_MAGNITUDE.length ||
    (magnitude.length === LQL_MAX_INTEGER_MAGNITUDE.length && magnitude <= LQL_MAX_INTEGER_MAGNITUDE);
}

export type QueryFilter = VisualQueryFilter;
export type QueryAggregate = VisualQueryAggregate;

interface VisualQueryBuilderProps {
  /** Active LQL query to hydrate the builder from on mount. Unsupported clauses are ignored. */
  initialQuery?: string;
  /** Optional per-tab saved visual builder state; takes precedence over parsing initialQuery. */
  savedState?: VisualQueryState;
  /** Called whenever the builder's internal state changes so tabs can preserve uncommitted edits. */
  onStateChange?: (state: VisualQueryState) => void;
  onApply: (query: string) => void;
  onCancel?: () => void;
  availableCustomAttributes?: string[];
}

export function VisualQueryBuilder({
  initialQuery,
  savedState,
  onStateChange,
  onApply,
  onCancel,
  availableCustomAttributes = [],
}: VisualQueryBuilderProps) {
  // Hydrate once on mount from saved tab state or the query that was active when
  // the builder was opened.
  const [{ initialState, originalQuery }] = useState(() => ({
    initialState: savedState ?? parseVisualLql(initialQuery),
    originalQuery: initialQuery?.trim() ?? "",
  }));
  const [source] = useState(initialState.source);
  const [timePreset, setTimePreset] = useState<string>(initialState.timePreset);
  const [filters, setFilters] = useState<QueryFilter[]>(initialState.filters);
  const [isAggregate, setIsAggregate] = useState<boolean>(initialState.isAggregate);
  const [aggregates, setAggregates] = useState<QueryAggregate[]>(initialState.aggregates);
  const [groupByField, setGroupByField] = useState<string>(initialState.groupByField);
  const [timeBucket, setTimeBucket] = useState<string>(initialState.timeBucket);
  const [useTimeBucket, setUseTimeBucket] = useState<boolean>(initialState.useTimeBucket);
  const [sortField, setSortField] = useState<string>(initialState.sortField);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialState.sortDir);
  const [limit, setLimit] = useState<number>(initialState.limit);
  const [hasEdits, setHasEdits] = useState(() => Boolean(savedState));
  const [sortTouched, setSortTouched] = useState(false);
  const [limitTouched, setLimitTouched] = useState(false);
  const preservedClauses = useMemo(
    () => initialState.preservedClauses ?? [],
    [initialState.preservedClauses],
  );
  const protectStructure = preservedClauses.some(
    (clause) => clause.placement !== "where" || !/^where\b/i.test(clause.raw),
  ) || (initialState.isAggregate && Boolean(initialState.stageOrder?.some((slot) => slot.kind === "sort")));
  // Without a typed scope graph, new/renamed fields may refer to another
  // definition after an extend. Aggregate shape can also orphan raw aliases.
  const canEditValues = !protectStructure || sameVisualPipeline(originalQuery, buildVisualLql(initialState));
  const initialFilters = new Map(initialState.filters.map((filter) => [filter.id, filter]));
  const numericValueInvalid = protectStructure && filters.some((filter) => {
    const initial = initialFilters.get(filter.id);
    return initial && isNumericFilter(initial) && !isSupportedVisualNumber(filter.value);
  });
  const queryModeLabelId = useId();
  const timeBucketCheckboxId = useId();
  const timeBucketSelectId = useId();
  const sortFieldId = useId();

  const onStateChangeRef = useRef(onStateChange);
  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  useEffect(() => {
    onStateChangeRef.current?.({
      source,
      timePreset,
      filters,
      isAggregate,
      aggregates,
      groupByField,
      timeBucket,
      useTimeBucket,
      sortField,
      sortDir,
      limit,
      preservedClauses,
      preservedAggregates: initialState.preservedAggregates,
      extraGroupByFields: initialState.extraGroupByFields,
      hasPreservedSort: initialState.hasPreservedSort,
      stageOrder: initialState.stageOrder,
      omitDefaultSort: !sortTouched && initialState.omitDefaultSort,
      omitDefaultLimit: !limitTouched && initialState.omitDefaultLimit,
    });
  }, [
    source,
    timePreset,
    filters,
    isAggregate,
    aggregates,
    groupByField,
    timeBucket,
    useTimeBucket,
    sortField,
    sortDir,
    limit,
    preservedClauses,
    initialState.preservedAggregates,
    initialState.extraGroupByFields,
    initialState.hasPreservedSort,
    initialState.stageOrder,
    initialState.omitDefaultSort,
    initialState.omitDefaultLimit,
    sortTouched,
    limitTouched,
  ]);

  const allFields = Array.from(
    new Set([
      ...LQL_CANONICAL_FIELDS,
      ...availableCustomAttributes,
      ...filters.map((f) => f.field),
      ...aggregates.map((a) => a.field).filter(Boolean),
      ...(groupByField ? [groupByField] : []),
      ...(sortField ? [sortField] : []),
    ])
  ).filter(isLqlIdentifier);

  const addFilter = () => {
    if (protectStructure) return;
    setHasEdits(true);
    setFilters((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(2, 9),
        field: "service",
        operator: "=",
        value: "",
      },
    ]);
  };

  const removeFilter = (id: string) => {
    if (protectStructure) return;
    setHasEdits(true);
    setFilters((prev) => prev.filter((f) => f.id !== id));
  };

  const updateFilter = (id: string, updates: Partial<QueryFilter>) => {
    if (protectStructure) {
      const initial = initialFilters.get(id);
      if (!canEditValues || !initial || updates.value === undefined) return;
      setHasEdits(true);
      const value = updates.value;
      const stringValue = !isNumericFilter(initial);
      setFilters((prev) => prev.map((filter) => filter.id === id
        ? { ...filter, value, ...(stringValue ? { quoted: true, allowEmptyValue: true } : {}) }
        : filter));
      return;
    }
    setHasEdits(true);
    setFilters((prev) =>
      prev.map((f) =>
        f.id === id
          ? {
              ...f,
              ...updates,
              ...(updates.field !== undefined && updates.field !== f.field
                ? { quoted: undefined }
                : {}),
            }
          : f,
      ),
    );
  };

  const addAggregate = () => {
    if (protectStructure) return;
    setHasEdits(true);
    setAggregates((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(2, 9),
        fn: "p95",
        field: "duration_ms",
      },
    ]);
  };

  const removeAggregate = (id: string) => {
    if (protectStructure) return;
    setHasEdits(true);
    setAggregates((prev) => prev.filter((a) => a.id !== id));
  };

  const updateAggregate = (id: string, updates: Partial<QueryAggregate>) => {
    if (protectStructure) return;
    setHasEdits(true);
    setAggregates((prev) => prev.map((a) => (a.id === id ? { ...a, ...updates } : a)));
  };

  const generatedLql = buildVisualLql({
    source,
    timePreset,
    filters,
    isAggregate,
    aggregates,
    groupByField,
    timeBucket,
    useTimeBucket,
    sortField,
    sortDir,
    limit,
    preservedClauses,
    preservedAggregates: initialState.preservedAggregates,
    extraGroupByFields: initialState.extraGroupByFields,
    hasPreservedSort: initialState.hasPreservedSort,
    stageOrder: initialState.stageOrder,
    omitDefaultSort: !sortTouched && initialState.omitDefaultSort,
    omitDefaultLimit: !limitTouched && initialState.omitDefaultLimit,
  });

  const effectiveLql = !hasEdits && originalQuery ? originalQuery : generatedLql;

  const handleApply = () => {
    if (!numericValueInvalid) onApply(effectiveLql);
  };

  return (
    <div className="bg-card border border-border rounded-lg p-4 space-y-5 shadow-sm">
      <div className="flex items-center justify-between border-b border-border/50 pb-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Visual Query Builder</h2>
          <Badge variant="outline" className="text-[10px]">GUI Mode</Badge>
        </div>
        <div className="flex items-center gap-2">
          {onCancel && (
            <Button variant="ghost" size="sm" onClick={onCancel} className="text-xs">
              Cancel
            </Button>
          )}
          <Button size="sm" onClick={handleApply} disabled={numericValueInvalid} className="gap-1.5 text-xs">
            <Play className="h-3.5 w-3.5" />
            Apply & Run LQL
          </Button>
        </div>
      </div>

      {preservedClauses.length > 0 && (
        <div
          role="status"
          data-testid="preserved-raw-clauses-banner"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-amber-500/10 dark:bg-amber-950/25 border border-amber-500/35 dark:border-amber-700/40 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0" />
            <span className="font-semibold text-amber-800 dark:text-amber-200">
              Preserved Raw Clauses ({preservedClauses.length})
            </span>
            <span className="text-amber-700/90 dark:text-amber-300/80">
              Unsupported LQL clauses stay intact when you apply.
            </span>
            {preservedClauses.map((clause) => (
              <code
                key={clause.id}
                className="px-2 py-0.5 rounded bg-background/80 dark:bg-[#14110b] border border-amber-500/35 dark:border-amber-700/40 font-mono text-[11px] text-amber-900 dark:text-amber-200"
              >
                {clause.raw}
              </code>
            ))}
          </div>
          {onCancel && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onCancel}
              className="h-7 px-2.5 text-[11px] font-medium text-amber-800 dark:text-amber-200 hover:text-amber-900 dark:hover:text-amber-100 hover:bg-amber-500/15 border border-amber-500/35 dark:border-amber-700/40 shrink-0"
            >
              Edit in Monaco Mode
            </Button>
          )}
        </div>
      )}

      {/* Source and Time Window */}
      {protectStructure && (
        <p role="status" className="text-xs text-muted-foreground">
          {canEditValues
            ? "Only existing filter values can change here. Use Monaco to edit the pipeline structure."
            : "This query stays unchanged here. Use Monaco to edit it safely."}
        </p>
      )}
      {numericValueInvalid && (
        <p role="alert" className="text-xs text-status-warning">
          Enter a number within the LQL range, using a leading digit for decimals (0.5).
        </p>
      )}

      <fieldset disabled={protectStructure} className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <FormField
          label={
            <>
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Data Source
            </>
          }
          labelClassName="text-xs font-medium text-muted-foreground flex items-center gap-1.5"
        >
          {({ id }) => (
            <Select
              id={id}
              value={source}
              disabled
              className="w-full h-8 rounded-md bg-muted/50 border border-input px-2 text-xs"
            >
              <option value="events">events (Canonical wide events)</option>
              {source !== "events" && <option value={source}>{source}</option>}
            </Select>
          )}
        </FormField>

        <FormField label="Time Window">
          {({ id }) => (
            <Select
              id={id}
              value={timePreset}
              onChange={(e) => {
                setHasEdits(true);
                setTimePreset(e.target.value);
              }}
              className="w-full h-8 rounded-md bg-muted/50 border border-input px-2 text-xs"
            >
              <option value="15m">Last 15 minutes</option>
              <option value="1h">Last 1 hour</option>
              <option value="6h">Last 6 hours</option>
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="all">All time</option>
            </Select>
          )}
        </FormField>

        <FormField
          label={
            <>
              <Hash className="h-3.5 w-3.5" aria-hidden="true" />
              Limit
            </>
          }
          labelClassName="text-xs font-medium text-muted-foreground flex items-center gap-1.5"
        >
          <Input
            type="number"
            value={limit}
            onChange={(e) => {
              setHasEdits(true);
              setLimitTouched(true);
              setLimit(Number(e.target.value) || 100);
            }}
            className="w-full h-8 rounded-md bg-muted/50 border border-input px-2 text-xs font-mono"
            min={1}
            max={10000}
          />
        </FormField>
      </fieldset>

      {/* Filters Section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 uppercase tracking-wider">
            <Filter className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Filters ({filters.length})
          </span>
          <Button variant="outline" size="sm" onClick={addFilter} disabled={protectStructure} className="h-7 text-xs gap-1">
            <Plus className="h-3 w-3" aria-hidden="true" />
            Add Filter
          </Button>
        </div>

        {filters.length === 0 ? (
          <div className="text-xs text-muted-foreground italic py-2 bg-muted/20 border border-dashed border-border/60 rounded text-center">
            No custom filters added. (Matching all events in time range)
          </div>
        ) : (
          <div className="space-y-2">
            {filters.map((f, index) => (
              <div key={f.id} className="flex items-center gap-2 bg-muted/30 p-2 rounded-md border border-border/40">
                <Select
                  aria-label={`Filter ${index + 1} field`}
                  value={f.field}
                  disabled={protectStructure}
                  onChange={(e) => updateFilter(f.id, { field: e.target.value })}
                  className="h-8 rounded bg-background border border-input px-2 text-xs flex-1"
                >
                  {allFields.map((field) => (
                    <option key={field} value={field}>
                      {field}
                    </option>
                  ))}
                </Select>

                <Select
                  aria-label={`Filter ${index + 1} operator`}
                  value={f.operator}
                  disabled={protectStructure}
                  onChange={(e) =>
                    updateFilter(f.id, {
                      operator: e.target.value as QueryFilter["operator"],
                    })
                  }
                  className="h-8 rounded bg-background border border-input px-2 text-xs w-28"
                >
                  <option value="=">equals (=)</option>
                  <option value="!=">not equals (!=)</option>
                  <option value="contains">contains</option>
                  <option value=">">&gt;</option>
                  <option value="<">&lt;</option>
                  <option value=">=">&gt;=</option>
                  <option value="<=">&lt;=</option>
                </Select>

                <Input
                  aria-label={`Filter ${index + 1} value`}
                  value={f.value}
                  disabled={!canEditValues}
                  onChange={(e) => updateFilter(f.id, { value: e.target.value })}
                  placeholder="value (e.g. error, 500, checkout)"
                  className="h-8 text-xs flex-1 font-mono"
                />

                <IconButton
                  label={`Remove filter ${index + 1}`}
                  variant="ghost"
                  size="sm"
                  onClick={() => removeFilter(f.id)}
                  disabled={protectStructure}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconButton>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mode Switch: Raw vs Aggregate */}
      <fieldset disabled={protectStructure} className="border-t border-border/50 pt-3 space-y-3">
        <div className="flex items-center gap-3">
          <span
            id={queryModeLabelId}
            className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5"
          >
            <BarChart3 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Query Mode
          </span>
          <div role="group" aria-labelledby={queryModeLabelId} className="flex items-center gap-1 bg-muted p-0.5 rounded-md">
            <ToggleButton
              pressed={!isAggregate}
              variant="ghost"
              size="sm"
              onClick={() => {
                setHasEdits(true);
                setSortTouched(true);
                setIsAggregate(false);
              }}
              className={`h-auto px-3 py-1 text-xs rounded font-medium transition-colors ${
                !isAggregate ? "bg-background shadow text-foreground hover:bg-background" : "text-muted-foreground"
              }`}
            >
              Raw Event Stream
            </ToggleButton>
            <ToggleButton
              pressed={isAggregate}
              variant="ghost"
              size="sm"
              onClick={() => {
                setHasEdits(true);
                setSortTouched(true);
                setIsAggregate(true);
              }}
              className={`h-auto px-3 py-1 text-xs rounded font-medium transition-colors ${
                isAggregate ? "bg-background shadow text-foreground hover:bg-background" : "text-muted-foreground"
              }`}
            >
              Summarize & Aggregate
            </ToggleButton>
          </div>
        </div>

        {isAggregate ? (
          <div className="space-y-3 bg-muted/20 p-3 rounded-lg border border-border/60">
            {/* Aggregates List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">Aggregations</span>
                <Button variant="outline" size="sm" onClick={addAggregate} className="h-6 text-[11px] gap-1">
                  <Plus className="h-2.5 w-2.5" aria-hidden="true" /> Add Metric
                </Button>
              </div>
              {aggregates.map((agg, index) => (
                <div key={agg.id} className="flex items-center gap-2">
                  <Select
                    aria-label={`Metric ${index + 1} function`}
                    value={agg.fn}
                    onChange={(e) =>
                      updateAggregate(agg.id, {
                        fn: e.target.value as QueryAggregate["fn"],
                      })
                    }
                    className="h-7 rounded bg-background border border-input px-2 text-xs w-32"
                  >
                    <option value="count">count()</option>
                    <option value="p95">p95()</option>
                    <option value="p99">p99()</option>
                    <option value="p50">p50()</option>
                    <option value="avg">avg()</option>
                    <option value="sum">sum()</option>
                    <option value="min">min()</option>
                    <option value="max">max()</option>
                    <option value="dcount">dcount()</option>
                  </Select>

                  {agg.fn !== "count" && (
                    <Select
                      aria-label={`Metric ${index + 1} field`}
                      value={agg.field || "duration_ms"}
                      onChange={(e) => updateAggregate(agg.id, { field: e.target.value })}
                      className="h-7 rounded bg-background border border-input px-2 text-xs flex-1 font-mono"
                    >
                      {allFields.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </Select>
                  )}

                  {aggregates.length > 1 && (
                    <IconButton
                      label={`Remove metric ${index + 1}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => removeAggregate(agg.id)}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                    </IconButton>
                  )}
                </div>
              ))}
            </div>

            {/* Group By Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border/40">
              <FormField label="Group By Field" className="space-y-1">
                {({ id }) => (
                  <Select
                    id={id}
                    value={groupByField}
                    onChange={(e) => {
                      setHasEdits(true);
                      setGroupByField(e.target.value);
                    }}
                    className="w-full h-7 rounded bg-background border border-input px-2 text-xs font-mono"
                  >
                    <option value="">(None)</option>
                    {allFields.map((field) => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label htmlFor={timeBucketSelectId}>Time Bucket</Label>
                  <input
                    type="checkbox"
                    checked={useTimeBucket}
                    onChange={(e) => {
                      setHasEdits(true);
                      setUseTimeBucket(e.target.checked);
                    }}
                    id={timeBucketCheckboxId}
                    aria-label="Enable time bucket"
                    className="rounded text-primary"
                  />
                </div>
                <Select
                  id={timeBucketSelectId}
                  value={timeBucket}
                  onChange={(e) => {
                    setHasEdits(true);
                    setTimeBucket(e.target.value);
                  }}
                  disabled={!useTimeBucket}
                  className="w-full h-7 rounded bg-background border border-input px-2 text-xs disabled:opacity-50"
                >
                  <option value="1m">1 minute</option>
                  <option value="5m">5 minutes</option>
                  <option value="15m">15 minutes</option>
                  <option value="1h">1 hour</option>
                  <option value="1d">1 day</option>
                </Select>
              </div>
            </div>
          </div>
        ) : (
          /* Raw Sort Controls */
          <div className="flex items-center gap-2 bg-muted/20 p-2.5 rounded-lg border border-border/60">
            <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <Label htmlFor={sortFieldId}>Sort by:</Label>
            <Select
              id={sortFieldId}
              value={sortField}
              onChange={(e) => {
                setHasEdits(true);
                setSortTouched(true);
                setSortField(e.target.value);
              }}
              className="h-7 rounded bg-background border border-input px-2 text-xs font-mono"
            >
              {allFields.map((field) => (
                <option key={field} value={field}>
                  {field}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Sort direction"
              value={sortDir}
              onChange={(e) => {
                setHasEdits(true);
                setSortTouched(true);
                setSortDir(e.target.value as "asc" | "desc");
              }}
              className="h-7 rounded bg-background border border-input px-2 text-xs"
            >
              <option value="desc">desc (Newest / Highest first)</option>
              <option value="asc">asc (Oldest / Lowest first)</option>
            </Select>
          </div>
        )}
      </fieldset>

      {/* Live Generated LQL Preview */}
      <div className="bg-background/80 rounded border border-border p-2.5 text-xs font-mono text-muted-foreground">
        <span className="text-[10px] uppercase font-semibold text-primary block mb-1">Generated LQL:</span>
        <code className="text-foreground">{effectiveLql}</code>
      </div>
    </div>
  );
}
