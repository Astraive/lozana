import { memo, useState, useMemo, useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Search,
  Plus,
  Minus,
  LayoutGrid,
  Pin,
  ChevronDown,
  ChevronRight,
  Filter,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LozaEvent } from "@/types/event";
import { getServiceName, normalizeLozaEvent } from "@/lib/events/normalize";
import { LQL_CANONICAL_FIELDS } from "@/lib/lql/monaco-lql";
import { isLqlIdentifier } from "@/lib/lql/query-contract";
import { cn } from "@/lib/utils";

interface FacetValue {
  value: string;
  count: number;
  percentage: number;
}

interface FacetGroup {
  key: string;
  label: string;
  isAttribute?: boolean;
  values: FacetValue[];
}

interface FacetSidebarProps {
  events: (LozaEvent | Record<string, unknown>)[];
  onAddFilter: (field: string, operator: "=" | "!=", value: string) => void;
  onGroupBy?: (field: string) => void;
  pinnedFacets?: string[];
  onTogglePinFacet?: (facetKey: string) => void;
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  className?: string;
}

const DEFAULT_PINNED_FACETS = ["service", "level", "environment", "kind", "status_code"];

export const MAX_ATTR_FLATTEN_DEPTH = 3;
export const MAX_DISCOVERED_ATTR_KEYS = 50;

export interface StandardFacetField {
  canonicalKey: string;
  sourcePaths: readonly string[];
}

const CANONICAL_LQL_FIELD_SET = new Set(LQL_CANONICAL_FIELDS);

const RAW_STANDARD_FACET_FIELDS: readonly StandardFacetField[] = [
  { canonicalKey: "service", sourcePaths: ["service"] },
  { canonicalKey: "level", sourcePaths: ["level"] },
  { canonicalKey: "environment", sourcePaths: ["environment"] },
  { canonicalKey: "kind", sourcePaths: ["kind"] },
  { canonicalKey: "outcome", sourcePaths: ["outcome"] },
  { canonicalKey: "status_code", sourcePaths: ["status_code"] },
  { canonicalKey: "route", sourcePaths: ["route"] },
  { canonicalKey: "method", sourcePaths: ["method"] },
  { canonicalKey: "http.host", sourcePaths: ["http.host", "host"] },
  { canonicalKey: "error.type", sourcePaths: ["error.type", "error_type"] },
];

/**
 * Standard facet definitions validated against `LQL_CANONICAL_FIELDS` so
 * unmapped legacy projection keys (such as `host` or `error_type`) can never
 * be emitted into LQL queries.
 */
export const STANDARD_FACET_FIELDS: readonly StandardFacetField[] =
  RAW_STANDARD_FACET_FIELDS.filter((field) =>
    CANONICAL_LQL_FIELD_SET.has(field.canonicalKey),
  );

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toScalarFacetValue(value: unknown): string | null {
  if (typeof value === "string") {
    return value.length > 0 ? value : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  return null;
}

/**
 * Recursively flatten nested plain objects inside `evt.attrs` up to `maxDepth`
 * into `[attrs.<path>, scalarValue]` pairs. Non-scalar objects beyond
 * `maxDepth`, arrays, null/undefined, and invalid LQL identifiers are skipped.
 */
export function flattenEventAttrs(
  attrs: unknown,
  options: {
    maxDepth?: number;
    maxKeys?: number;
    discoveredKeys?: Set<string>;
  } = {},
): Array<[string, string]> {
  if (!isPlainObject(attrs)) return [];
  const maxDepth = options.maxDepth ?? MAX_ATTR_FLATTEN_DEPTH;
  const maxKeys = options.maxKeys ?? MAX_DISCOVERED_ATTR_KEYS;
  const discoveredKeys = options.discoveredKeys ?? new Set<string>();
  const results: Array<[string, string]> = [];

  const visit = (obj: Record<string, unknown>, prefix: string, depth: number) => {
    for (const [key, val] of Object.entries(obj)) {
      const fullKey = `${prefix}.${key}`;
      // Only expose keys that are valid LQL identifiers: an attr key containing
      // e.g. a pipe could otherwise be interpolated into a pipeline stage.
      if (!isLqlIdentifier(fullKey)) continue;

      if (Array.isArray(val) || val === null || val === undefined) {
        continue;
      }

      if (isPlainObject(val)) {
        if (depth < maxDepth) {
          visit(val, fullKey, depth + 1);
        }
        continue;
      }

      const scalar = toScalarFacetValue(val);
      if (scalar === null) continue;

      if (!discoveredKeys.has(fullKey)) {
        if (discoveredKeys.size >= maxKeys) continue;
        discoveredKeys.add(fullKey);
      }
      results.push([fullKey, scalar]);
    }
  };

  visit(attrs, "attrs", 1);
  return results;
}

export const FacetSidebar = memo(function FacetSidebar({
  events,
  onAddFilter,
  onGroupBy,
  pinnedFacets = DEFAULT_PINNED_FACETS,
  onTogglePinFacet,
  isLoading = false,
  isError = false,
  errorMessage,
  onRetry,
  className,
}: FacetSidebarProps) {
  const accordionId = useId();
  const [search, setSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const facetGroups = useMemo(() => {
    if (!events || events.length === 0) return [];

    const counts: Record<string, Record<string, number>> = {};
    const discoveredAttrKeys = new Set<string>();
    const totalEvents = events.length;

    for (const field of STANDARD_FACET_FIELDS) {
      counts[field.canonicalKey] = {};
    }

    const extractFacetValue = (normalized: LozaEvent, key: string): string | undefined => {
      switch (key) {
        case "service": {
          const name = getServiceName(normalized.service);
          return name || undefined;
        }
        case "environment":
          return normalized.deployment?.environment ?? normalized.environment;
        case "http.host":
          return normalized.http?.host;
        case "error.type":
          return normalized.error?.type;
        case "status_code": {
          const code = normalized.status_code ?? normalized.http?.status_code;
          return code !== undefined ? String(code) : undefined;
        }
        case "route":
          return normalized.route ?? normalized.http?.route;
        case "method":
          return normalized.method ?? normalized.http?.method;
        default: {
          const val = (normalized as unknown as Record<string, unknown>)[key];
          return toScalarFacetValue(val) ?? undefined;
        }
      }
    };

    // Also scan dynamic attrs.*
    for (const evt of events) {
      const normalized = normalizeLozaEvent(evt);
      for (const field of STANDARD_FACET_FIELDS) {
        const strVal = extractFacetValue(normalized, field.canonicalKey);
        if (strVal) {
          counts[field.canonicalKey][strVal] = (counts[field.canonicalKey][strVal] || 0) + 1;
        }
      }
      // Flatten nested plain objects in attrs up to depth 3
      const attrEntries = flattenEventAttrs(normalized.attrs, {
        maxDepth: MAX_ATTR_FLATTEN_DEPTH,
        maxKeys: MAX_DISCOVERED_ATTR_KEYS,
        discoveredKeys: discoveredAttrKeys,
      });
      for (const [fullKey, strVal] of attrEntries) {
        if (!counts[fullKey]) counts[fullKey] = {};
        counts[fullKey][strVal] = (counts[fullKey][strVal] || 0) + 1;
      }
    }

    const groups: FacetGroup[] = [];

    for (const [key, valMap] of Object.entries(counts)) {
      const entries = Object.entries(valMap);
      if (entries.length === 0) continue;

      // Sort descending by count
      entries.sort((a, b) => b[1] - a[1]);

      const values: FacetValue[] = entries.slice(0, 15).map(([val, count]) => ({
        value: val,
        count,
        percentage: Math.round((count / totalEvents) * 100),
      }));

      groups.push({
        key,
        label: key.startsWith("attrs.") ? key.replace("attrs.", "") : key,
        isAttribute: key.startsWith("attrs."),
        values,
      });
    }

    // Sort: pinned first, then by number of unique values
    return groups.sort((a, b) => {
      const aPinned = pinnedFacets.includes(a.key);
      const bPinned = pinnedFacets.includes(b.key);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      return b.values.length - a.values.length;
    });
  }, [events, pinnedFacets]);

  const filteredGroups = useMemo(() => {
    if (!search.trim()) return facetGroups;
    const q = search.toLowerCase();
    return facetGroups
      .map((g) => {
        const matchesGroup = g.key.toLowerCase().includes(q) || g.label.toLowerCase().includes(q);
        const matchedValues = g.values.filter((v) => v.value.toLowerCase().includes(q));
        if (matchesGroup || matchedValues.length > 0) {
          return {
            ...g,
            values: matchesGroup ? g.values : matchedValues,
          };
        }
        return null;
      })
      .filter((g): g is FacetGroup => g !== null);
  }, [facetGroups, search]);

  return (
    <div
      className={cn(
        "w-64 border-r border-border bg-card/60 flex flex-col h-full overflow-hidden select-none",
        className
      )}
    >
      {/* Header */}
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Filter className="h-3.5 w-3.5 text-primary" />
            <span>Facets & Dimensions</span>
          </div>
          {isError ? (
            <Badge variant="error" className="text-[10px] font-mono">
              Error
            </Badge>
          ) : isLoading && events.length === 0 ? (
            <Badge variant="outline" className="text-[10px] font-mono">
              Loading
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] font-mono">
              {events.length} rows
            </Badge>
          )}
        </div>

        <div className="relative">
          <Search className="absolute left-2 top-2 h-3 w-3 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter fields & values..."
            className="h-7 text-xs pl-7 bg-background"
          />
        </div>
      </div>

      {/* Facets List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {isError ? (
          <div className="rounded-md border border-status-error-border bg-status-error-surface p-3 text-center space-y-2">
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-status-error">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Facets unavailable</span>
            </div>
            <p className="text-[11px] font-mono text-muted-foreground break-words">
              {errorMessage || "Query failed. Fix the query or retry."}
            </p>
            {onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry} className="h-7 text-xs gap-1">
                <RefreshCw className="h-3 w-3" />
                Retry
              </Button>
            )}
          </div>
        ) : isLoading && events.length === 0 ? (
          <div className="text-center py-8 text-xs text-muted-foreground flex items-center justify-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
            <span>Loading facets...</span>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="text-center py-8 text-xs text-muted-foreground italic">
            No facets discovered from current results.
          </div>
        ) : (
          filteredGroups.map((group, idx) => {
            const isCollapsed = collapsedGroups[group.key];
            const isPinned = pinnedFacets.includes(group.key);
            const panelId = `${accordionId}-panel-${idx}`;

            return (
              <div key={group.key} className="border border-border/50 rounded-md bg-card overflow-hidden">
                {/* Group Header */}
                <div className="flex items-center justify-between gap-1 p-2 hover:bg-accent/40 transition-colors">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-controls={!isCollapsed ? panelId : undefined}
                    onClick={() => toggleGroup(group.key)}
                    className="flex flex-1 min-w-0 items-center gap-1.5 overflow-hidden text-left cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
                    )}
                    <span className="text-xs font-medium text-foreground truncate">
                      {group.label}
                    </span>
                    {group.isAttribute && (
                      <Badge variant="accent" className="text-[9px] h-3.5 px-1">
                        attr
                      </Badge>
                    )}
                  </button>

                  <div className="flex items-center gap-1 flex-shrink-0">
                    {onGroupBy && (
                      <button
                        type="button"
                        title={`Group by ${group.key}`}
                        aria-label={`Group by ${group.key}`}
                        onClick={() => onGroupBy(group.key)}
                        className="text-muted-foreground hover:text-primary p-0.5 rounded hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <LayoutGrid className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    {onTogglePinFacet && (
                      <button
                        type="button"
                        title={isPinned ? "Unpin facet" : "Pin facet"}
                        aria-label={isPinned ? `Unpin ${group.label} facet` : `Pin ${group.label} facet`}
                        onClick={() => onTogglePinFacet(group.key)}
                        className={`p-0.5 rounded hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isPinned ? "text-primary bg-primary/15" : "text-muted-foreground"
                        }`}
                      >
                        <Pin className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Values List */}
                {!isCollapsed && (
                  <div id={panelId} className="px-2 pb-2 pt-0.5 space-y-1">
                    {group.values.map((val) => (
                      <div
                        key={val.value}
                        className="group flex items-center justify-between text-xs py-0.5 px-1 rounded hover:bg-accent/50 transition-colors relative"
                      >
                        {/* Progress bar background */}
                        <div
                          className="absolute inset-0 bg-primary/10 rounded pointer-events-none opacity-40 group-hover:opacity-70 transition-opacity"
                          style={{ width: `${Math.max(val.percentage, 4)}%` }}
                        />

                        <span className="truncate text-[11px] font-mono z-10 mr-1 max-w-[130px]" title={val.value}>
                          {val.value}
                        </span>

                        <div className="flex items-center gap-1 z-10">
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {val.count}
                          </span>

                          {/* Quick Filter Actions */}
                          <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity ml-1">
                            <button
                              type="button"
                              title="Filter include"
                              aria-label={`Include ${group.label} = ${val.value}`}
                              onClick={() => onAddFilter(group.key, "=", val.value)}
                              className="h-4 w-4 rounded bg-primary/20 hover:bg-primary text-primary hover:text-primary-foreground flex items-center justify-center text-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              title="Filter exclude"
                              aria-label={`Exclude ${group.label} = ${val.value}`}
                              onClick={() => onAddFilter(group.key, "!=", val.value)}
                              className="h-4 w-4 rounded bg-destructive/20 hover:bg-destructive text-destructive hover:text-destructive-foreground flex items-center justify-center text-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Minus className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});
