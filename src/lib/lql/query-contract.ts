import {
  findTopLevelWord,
  hasUnclosedLineComment,
  scanLql,
  splitTopLevelByDelimiter,
  stripLqlLineComments,
} from "./scanner";
import {
  isValidAbsoluteRange,
  parseUtcInput,
  type TimeRange,
} from "@/lib/time-range";
import { LQL_CATALOG } from "./wasm-client";

export const LQL_QUERY_CONTRACT_VERSION = LQL_CATALOG.contract_version;

export type QueryOperator = "=" | "!=" | "contains" | ">" | "<" | ">=" | "<=";
export type AggregateFunction = "count" | "p50" | "p95" | "p99" | "avg" | "sum" | "min" | "max" | "dcount";

const QUERY_OPERATORS = new Set<QueryOperator>(["=", "!=", "contains", ">", "<", ">=", "<="]);

export interface VisualQueryFilter {
  id: string;
  field: string;
  operator: QueryOperator;
  value: string;
  allowEmptyValue?: boolean;
}

export interface VisualQueryAggregate {
  id: string;
  fn: AggregateFunction;
  field: string;
  alias?: string;
}

export type PreservedClausePlacement = "where" | "pre-summarize" | "post-summarize" | "tail" | "inline";

export interface PreservedLqlClause {
  id: string;
  raw: string;
  placement: PreservedClausePlacement;
}

export interface VisualQueryState {
  source: string;
  timePreset: string;
  filters: VisualQueryFilter[];
  isAggregate: boolean;
  aggregates: VisualQueryAggregate[];
  groupByField: string;
  timeBucket: string;
  useTimeBucket: boolean;
  sortField: string;
  sortDir: "asc" | "desc";
  limit: number;
  preservedClauses?: PreservedLqlClause[];
  preservedAggregates?: string[];
  extraGroupByFields?: string[];
  hasPreservedSort?: boolean;
}

export interface ParsedVisualQueryState extends VisualQueryState {
  preservedClauses: PreservedLqlClause[];
}
const RESERVED_ALIAS = new Set([
  ...LQL_CATALOG.keywords,
  ...LQL_CATALOG.aggregates,
]);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const DURATION = /^\d+(?:ms|s|m|h|d|w)$/;
const NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function isLqlIdentifier(value: string): boolean {
  return IDENTIFIER.test(value);
}

export function isLqlDuration(value: string): boolean {
  return DURATION.test(value);
}

export function requireLqlDuration(value: string): string {
  const trimmed = value.trim();
  if (!DURATION.test(trimmed)) {
    throw new Error(`invalid LQL duration: ${value}`);
  }
  return trimmed;
}

function requireIdentifier(value: string): string {
  if (!isLqlIdentifier(value)) throw new Error(`invalid LQL identifier: ${value}`);
  return value;
}

function requireAlias(value: string): string {
  const alias = requireIdentifier(value);
  if (RESERVED_ALIAS.has(alias.toLowerCase())) throw new Error(`reserved LQL output alias: ${alias}`);
  return alias;
}

function requireOperator(value: string): QueryOperator {
  if (!QUERY_OPERATORS.has(value as QueryOperator)) throw new Error(`invalid LQL filter operator: ${value}`);
  return value as QueryOperator;
}

// LQL string literals only decode \\, \", \n, and \t (see lql/src/lexer.rs).
// Normalize CRLF/CR to \n and strip other control characters/line terminators
// so no raw control character can break out of the literal and no unsupported
// escape sequence (like \r or \uXXXX) is left with a literal backslash.
const CONTROL_ESCAPES: Record<string, string> = {
  "\t": "\\t",
  "\n": "\\n",
};

function isControlCharacter(char: string): boolean {
  const code = char.charCodeAt(0);
  return code <= 0x1f || code === 0x7f || char === "\u2028" || char === "\u2029";
}

export function lqlStringLiteral(value: string): string {
  const normalized = value.replace(/\r\n?/g, "\n");
  let escaped = "";
  for (const char of normalized) {
    if (char === "\\") escaped += "\\\\";
    else if (char === '"') escaped += '\\"';
    else if (CONTROL_ESCAPES[char]) escaped += CONTROL_ESCAPES[char];
    else if (isControlCharacter(char)) continue;
    else escaped += char;
  }
  return `"${escaped}"`;
}

/**
 * Builds the LQL used by the "Query in Explore" navigation actions.
 *
 * Service names originate from backend data (service graph / error groups), so
 * they must be emitted as a properly escaped LQL string literal. Callers URL-
 * encode the result with `encodeURIComponent`, which only escapes the final
 * URL and does NOT escape `"` or `\` inside the LQL literal itself — a name
 * containing a quote would otherwise break out of the literal and inject LQL.
 */
export function buildServiceExploreQuery(
  service: string,
  options: { additionalFilter?: string; limit?: number } = {},
): string {
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 100)), 10_000);
  const additionalFilter = options.additionalFilter ? ` ${options.additionalFilter}` : "";
  return `from events | where service = ${lqlStringLiteral(service)}${additionalFilter} | sort timestamp desc | limit ${limit}`;
}

function lqlValue(value: string): string {
  const trimmed = value.trim();
  return NUMBER.test(trimmed) ? trimmed : lqlStringLiteral(value);
}

/**
 * Build a `where <field> <operator> <value>` stage from untrusted input.
 * The field is validated as an identifier and the value is always rendered
 * through the LQL literal escaper, so a quoted value cannot close its literal
 * and append further pipeline stages.
 */
export function buildLqlWhere(field: string, operator: QueryOperator, value: string): string {
  return `where ${requireIdentifier(field)} ${requireOperator(operator)} ${lqlValue(value)}`;
}

/**
 * Build a `summarize count() by <field>` stage with a validated group-by field.
 */
export function buildLqlCountBy(field: string): string {
  return `summarize count() by ${requireIdentifier(field)}`;
}

const POST_SUMMARIZE_STAGE = /^(?:sort|take|limit)\b/i;

/**
 * Insert a validated `where` stage into an LQL pipeline before the first
 * aggregation, projection, ordering, or limiting stage.
 */
export function insertLqlWhere(
  query: string,
  field: string,
  operator: QueryOperator,
  value: string,
): string {
  return insertLqlWhereStage(query, buildLqlWhere(field, operator, value));
}

/**
 * Insert a validated `summarize count() by <field>` stage before the first
 * `sort`, `take`, or `limit` stage. If the stage immediately preceding that
 * position is already a `summarize` stage, replace it in place.
 */
export function insertLqlGroupBy(query: string, field: string): string {
  const groupByStage = buildLqlCountBy(field);
  const rawStages = splitPipelineStages(query);
  const stages = rawStages.length > 0 ? rawStages : ["from events"];
  const firstPostIndex = stages.findIndex((stage) =>
    POST_SUMMARIZE_STAGE.test(getStageKeyword(stage)),
  );
  const insertIndex = firstPostIndex === -1 ? stages.length : firstPostIndex;

  if (
    insertIndex > 0 &&
    getStageKeyword(stages[insertIndex - 1]) === "summarize"
  ) {
    stages[insertIndex - 1] = groupByStage;
  } else {
    stages.splice(insertIndex, 0, groupByStage);
  }
  return stages.join(" | ");
}

/**
 * Build a `where service = <literal>` clause with an escaped service name.
 */
export function buildLqlServiceFilter(service: string): string {
  return `where service = ${lqlStringLiteral(service)}`;
}

const STAGE_KEYWORD_ALIASES: Record<string, string> = {
  order: "sort",
  skip: "offset",
  select: "project",
  time_series: "timeseries",
};

function canonicalizeStageKeyword(keyword: string): string {
  const lower = keyword.toLowerCase();
  return STAGE_KEYWORD_ALIASES[lower] ?? lower;
}

const WHERE_BOUNDARY_STAGES = new Set([
  "summarize",
  "timeseries",
  "project",
  "distinct",
  "sort",
  "top",
  "offset",
  "limit",
  "take",
]);

const GROUP_BY_BOUNDARY_STAGES = new Set([
  "sort",
  "top",
  "offset",
  "limit",
  "take",
]);

const TRAILING_POST_AGGREGATE_STAGE = /^(?:sort|take|limit)\b/i;

function getStageKeyword(stage: string): string {
  for (const token of scanLql(stage)) {
    if (token.type === "whitespace" || token.type === "comment") continue;
    return token.type === "word" ? canonicalizeStageKeyword(token.text) : "";
  }
  return "";
}

function splitPipelineStages(query: string): string[] {
  return splitTopLevel(query, "|")
    .map((stage) => stage.trim())
    .filter((stage) => stage.length > 0);
}

function joinPipelineStages(stages: string[]): string {
  if (stages.length === 0) return "";
  let result = stages[0];
  for (let i = 1; i < stages.length; i += 1) {
    const separator = hasUnclosedLineComment(stages[i - 1]) ? "\n| " : " | ";
    result += `${separator}${stages[i]}`;
  }
  return result;
}

function stripCommentsAndQuotes(text: string): string {
  let result = "";
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      result += '""';
      continue;
    }
    if (char === "#" || (char === "/" && text[i + 1] === "/")) {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (i < text.length) result += "\n";
      continue;
    }
    result += char;
  }
  return result;
}

const TIMESTAMP_FILTER_LEFT_RE = /\btimestamp\b\s*(?:>=|<=|!=|==|=|>|<|\bbetween\b|\bin\b)/i;
const TIMESTAMP_FILTER_RIGHT_RE = /(?:>=|<=|!=|==|=|>|<)\s*\btimestamp\b/i;

/**
 * Returns true when an LQL query already contains an explicit `timestamp`
 * comparison inside any `where` stage (ignoring comments, string literals,
 * `sort timestamp`, and `bin(timestamp, ...)` clauses).
 */
export function hasLqlTimestampFilter(query: string): boolean {
  const cleaned = stripCommentsAndQuotes(query);
  const stages = splitPipelineStages(cleaned);
  for (const stage of stages) {
    if (getStageKeyword(stage) !== "where") continue;
    const body = stage.replace(/^where\s+/i, "");
    if (
      TIMESTAMP_FILTER_LEFT_RE.test(body) ||
      TIMESTAMP_FILTER_RIGHT_RE.test(body)
    ) {
      return true;
    }
  }
  return false;
}

export interface ScopedLqlQueryResult {
  query: string;
  windowApplied: boolean;
  hasCustomTimestampFilter: boolean;
}

/**
 * Injects `where timestamp >= ago(<window>)` immediately after the `from`
 * stage when `window` is a valid LQL duration (not `"none"`) and the query
 * does not already contain an explicit timestamp filter.
 */
export function scopeLqlQueryToWindow(
  query: string,
  window: string,
): ScopedLqlQueryResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      query: trimmed,
      windowApplied: false,
      hasCustomTimestampFilter: false,
    };
  }

  const hasCustomTimestampFilter = hasLqlTimestampFilter(trimmed);
  if (window === "none" || !DURATION.test(window) || hasCustomTimestampFilter) {
    return {
      query: trimmed,
      windowApplied: false,
      hasCustomTimestampFilter,
    };
  }

  const stages = splitPipelineStages(trimmed);
  if (stages.length === 0) {
    return {
      query: trimmed,
      windowApplied: false,
      hasCustomTimestampFilter: false,
    };
  }

  const clause = `where timestamp >= ago(${window})`;
  const fromIndex = stages.findIndex((stage) => getStageKeyword(stage) === "from");
  if (fromIndex >= 0) {
    stages.splice(fromIndex + 1, 0, clause);
  } else {
    stages.unshift(clause);
  }

  return {
    query: joinPipelineStages(stages),
    windowApplied: true,
    hasCustomTimestampFilter: false,
  };
}
/**
 * Filter a `sort` (or `order`) stage after a `summarize` stage so that sort keys
 * referencing columns dropped by the aggregation are removed. Returns `null` if
 * no valid sort keys remain.
 */
function filterPostSummarizeSortStage(stage: string, allowedColumns: Set<string>): string | null {
  const tokens = scanLql(stage);
  const keywordToken = tokens.find(
    (token) => token.type !== "whitespace" && token.type !== "comment",
  );
  if (!keywordToken || keywordToken.type !== "word") return stage;
  if (canonicalizeStageKeyword(keywordToken.text) !== "sort") return stage;

  const leadingPrefix = stage.slice(0, keywordToken.start);
  const body = stage.slice(keywordToken.end).replace(/^\s*(?:by\s+)?/i, "");
  if (!body.trim()) return stage;

  const keptKeys: string[] = [];
  for (const part of splitTopLevel(body, ",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const keyMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_.]*)\b/);
    if (keyMatch && allowedColumns.has(keyMatch[1])) {
      keptKeys.push(trimmed);
    }
  }
  if (keptKeys.length === 0) return null;
  return `${leadingPrefix}sort ${keptKeys.join(", ")}`;
}

/**
 * Insert a `where ...` stage into an LQL pipeline before the first
 * aggregation, projection, ordering, or limiting stage (`summarize`,
 * `timeseries`/`time_series`, `project`/`select`, `distinct`, `sort`/`order`,
 * `top`, `offset`/`skip`, `limit`, `take`).
 */
export function insertLqlWhereStage(query: string, whereClause: string): string {
  const clause = whereClause.trim();
  if (!clause) return query;
  const stages = splitPipelineStages(query);
  if (stages.length === 0) {
    return `from events | ${clause}`;
  }
  const boundaryIndex = stages.findIndex((stage) =>
    WHERE_BOUNDARY_STAGES.has(getStageKeyword(stage)),
  );
  if (boundaryIndex === -1) {
    stages.push(clause);
  } else {
    stages.splice(boundaryIndex, 0, clause);
  }
  return joinPipelineStages(stages);
}

/**
 * Insert a `where <field> <operator> <value>` stage before the first
 * `summarize`, `timeseries`, `project`, `distinct`, `sort`, `top`, `offset`,
 * `take`, or `limit` stage so facet, grid, and inspector filters evaluate
 * against the full dataset instead of truncated results.
 */
export function insertLqlFilter(
  query: string,
  field: string,
  operator: QueryOperator,
  value: string,
): string {
  return insertLqlWhereStage(query, buildLqlWhere(field, operator, value));
}

/**
 * Apply a `summarize count() by <field>` stage before any trailing `sort`,
 * `take`, or `limit` stages (replacing an existing `summarize` stage if one is
 * already present).
 */
export function applyLqlGroupBy(query: string, field: string): string {
  const groupByStage = buildLqlCountBy(field);
  const stages = splitPipelineStages(query);
  if (stages.length === 0) {
    return `from events | ${groupByStage}`;
  }

  const existingSummarizeIndex = stages.findIndex((stage) =>
    getStageKeyword(stage) === "summarize",
  );
  if (existingSummarizeIndex !== -1) {
    return [
      ...stages.slice(0, existingSummarizeIndex),
      groupByStage,
      ...stages.slice(existingSummarizeIndex + 1),
    ].join(" | ");
  }

  let insertIndex = stages.length;
  while (
    insertIndex > 0 &&
    TRAILING_POST_AGGREGATE_STAGE.test(getStageKeyword(stages[insertIndex - 1]))
  ) {
    insertIndex -= 1;
  }

  return [
    ...stages.slice(0, insertIndex),
    groupByStage,
    ...stages.slice(insertIndex),
  ].join(" | ");
}

export interface GroupByRewriteResult {
  query: string;
  replacedSummarize: boolean;
}

/**
 * Insert or replace a `summarize count() by <field>` stage in an LQL pipeline.
 *
 * - If a `summarize` or `timeseries` stage already exists, it is replaced in
 *   place and `replacedSummarize` is `true`.
 * - Otherwise, `summarize count() by <field>` is inserted before the first
 *   `sort`, `top`, `offset`, `limit`, or `take` stage.
 * - Any `sort` stages following the resulting `summarize` stage that reference
 *   columns removed by the aggregation (anything other than `<field>` or
 *   `count`) are pruned or dropped.
 */
export function applyLqlGroupByStage(query: string, field: string): GroupByRewriteResult {
  const groupByStage = buildLqlCountBy(field);
  const stages = splitPipelineStages(query);
  if (stages.length === 0) {
    return { query: `from events | ${groupByStage}`, replacedSummarize: false };
  }

  const existingAggIndex = stages.findIndex((stage) => {
    const keyword = getStageKeyword(stage);
    return keyword === "summarize" || keyword === "timeseries";
  });

  let summarizeIndex: number;
  let replacedSummarize = false;

  if (existingAggIndex >= 0) {
    stages[existingAggIndex] = groupByStage;
    summarizeIndex = existingAggIndex;
    replacedSummarize = true;
  } else {
    const boundaryIndex = stages.findIndex((stage) =>
      GROUP_BY_BOUNDARY_STAGES.has(getStageKeyword(stage)),
    );
    if (boundaryIndex === -1) {
      summarizeIndex = stages.length;
      stages.push(groupByStage);
    } else {
      summarizeIndex = boundaryIndex;
      stages.splice(boundaryIndex, 0, groupByStage);
    }
  }

  const allowedPostAggColumns = new Set([field, "count"]);
  const nextStages: string[] = [];
  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i];
    if (i > summarizeIndex && getStageKeyword(stage) === "sort") {
      const filtered = filterPostSummarizeSortStage(stage, allowedPostAggColumns);
      if (filtered) nextStages.push(filtered);
      continue;
    }
    nextStages.push(stage);
  }

  return {
    query: joinPipelineStages(nextStages),
    replacedSummarize,
  };
}

export interface LqlQueryChip {
  stageIndex: number;
  kind: "filter" | "group";
  label: string;
  rawStage: string;
}

function isSingleStringLiteral(raw: string): boolean {
  const nonWhitespace = scanLql(raw).filter((t) => t.type !== "whitespace");
  return (
    nonWhitespace.length === 1 &&
    nonWhitespace[0].type === "string" &&
    nonWhitespace[0].terminated === true
  );
}

function formatWhereChipLabel(stage: string): string {
  const cleaned = stripLineComments(stage).trim();
  const body = cleaned.replace(/^where\s+/i, "").trim();
  const simple = body.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*(>=|<=|!=|==|=|>|<|contains)\s*(.+)$/i);
  if (simple) {
    const field = simple[1];
    const op = simple[2] === "==" ? "=" : simple[2];
    const rawVal = simple[3].trim();
    if (isSingleStringLiteral(rawVal)) {
      return `${field} ${op} ${unquoteLqlLiteral(rawVal)}`;
    }
    return `${field} ${op} ${rawVal}`;
  }
  return body;
}

function formatGroupChipLabel(stage: string): string {
  const keyword = getStageKeyword(stage);
  const cleaned = stripLineComments(stage).trim();
  if (keyword === "timeseries") {
    return cleaned;
  }
  const body = cleaned.replace(/^summarize\s+/i, "").trim();
  const byIndex = findTopLevelKeyword(body, "by");
  if (byIndex >= 0) {
    const groupPart = body.slice(byIndex + 2).trim();
    if (groupPart) return `group by ${groupPart}`;
  }
  return `summarize ${body}`;
}

/**
 * Extract active `where` filter and `summarize`/`timeseries` grouping chips
 * from an LQL query string so they can be inspected and removed in one click.
 */
export function extractLqlQueryChips(query: string): LqlQueryChip[] {
  const stages = splitPipelineStages(query);
  const chips: LqlQueryChip[] = [];
  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i];
    const keyword = getStageKeyword(stage);
    if (keyword === "where") {
      chips.push({
        stageIndex: i,
        kind: "filter",
        label: formatWhereChipLabel(stage),
        rawStage: stage,
      });
    } else if (keyword === "summarize" || keyword === "timeseries") {
      chips.push({
        stageIndex: i,
        kind: "group",
        label: formatGroupChipLabel(stage),
        rawStage: stage,
      });
    }
  }
  return chips;
}

/**
 * Remove a pipeline stage by its index (matching `LqlQueryChip.stageIndex`).
 */
export function removeLqlStageAt(query: string, stageIndex: number): string {
  const stages = splitPipelineStages(query);
  if (stageIndex < 0 || stageIndex >= stages.length) return query;
  stages.splice(stageIndex, 1);
  return joinPipelineStages(stages);
}

/**
 * Remove all active `where`, `summarize`, and `timeseries` stages from an LQL query.
 */
export function clearLqlFilterAndGroupStages(query: string): string {
  const stages = splitPipelineStages(query).filter((stage) => {
    const keyword = getStageKeyword(stage);
    return keyword !== "where" && keyword !== "summarize" && keyword !== "timeseries";
  });
  return stages.length > 0 ? joinPipelineStages(stages) : "from events | limit 100";
}

export function buildVisualLql(state: VisualQueryState): string {
  const parts = [`from ${requireIdentifier(state.source)}`];
  const preserved = state.preservedClauses ?? [];
  const wherePreserved = preserved.filter((c) => c.placement === "where");
  const preSummarizePreserved = preserved.filter((c) => c.placement === "pre-summarize");
  const postSummarizePreserved = preserved.filter((c) => c.placement === "post-summarize");
  const tailPreserved = preserved.filter((c) => c.placement === "tail");

  if (state.timePreset && state.timePreset !== "all") {
    if (!DURATION.test(state.timePreset)) throw new Error(`invalid LQL duration: ${state.timePreset}`);
    parts.push(`where timestamp >= ago(${state.timePreset})`);
  }

  for (const clause of wherePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  for (const filter of state.filters) {
    if (filter.value === "" && !filter.allowEmptyValue) continue;
    const field = requireIdentifier(filter.field);
    const operator = requireOperator(filter.operator);
    parts.push(operator === "contains"
      ? `where ${field} contains ${lqlStringLiteral(filter.value)}`
      : `where ${field} ${operator} ${lqlValue(filter.value)}`);
  }

  for (const clause of preSummarizePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  if (state.isAggregate) {
    const aliases = new Map<string, number>();
    const aggregateExpressions = state.aggregates.map((aggregate) => {
      const field = aggregate.fn === "count" ? "" : requireIdentifier(aggregate.field || "duration_ms");
      const baseAlias = aggregate.alias
        ? requireAlias(aggregate.alias)
        : aggregate.fn === "count"
        ? "event_count"
        : `${aggregate.fn}_${field.replace(/\./g, "_")}`;
      const occurrence = (aliases.get(baseAlias) ?? 0) + 1;
      aliases.set(baseAlias, occurrence);
      const alias = occurrence === 1 ? baseAlias : `${baseAlias}_${occurrence}`;
      const expression = aggregate.fn === "count" ? "count()" : `${aggregate.fn}(${field})`;
      return { expression: `${alias} = ${expression}`, alias };
    });
    const preservedAggs = (state.preservedAggregates ?? [])
      .map((expr) => expr.trim())
      .filter((expr) => expr.length > 0);
    if (aggregateExpressions.length === 0 && preservedAggs.length === 0) {
      aggregateExpressions.push({ expression: "event_count = count()", alias: "event_count" });
    }

    const groups: string[] = [];
    if (state.useTimeBucket) {
      if (!DURATION.test(state.timeBucket)) throw new Error(`invalid LQL duration: ${state.timeBucket}`);
      groups.push(`bin(timestamp, ${state.timeBucket})`);
    }
    if (state.groupByField) groups.push(requireIdentifier(state.groupByField));
    for (const extra of state.extraGroupByFields ?? []) {
      const trimmedExtra = extra.trim();
      if (trimmedExtra && !groups.includes(trimmedExtra)) {
        groups.push(trimmedExtra);
      }
    }

    const allAggExpressions = [
      ...aggregateExpressions.map(({ expression }) => expression),
      ...preservedAggs,
    ];
    parts.push(`summarize ${allAggExpressions.join(", ")}${groups.length ? ` by ${groups.join(", ")}` : ""}`);

    if (!state.hasPreservedSort) {
      const validAggregateSortFields = new Set<string>([
        ...(state.useTimeBucket ? ["bin"] : []),
        ...aggregateExpressions.map(({ alias }) => alias),
        ...(state.groupByField ? [state.groupByField] : []),
        ...(state.extraGroupByFields ?? []).filter(isLqlIdentifier),
      ]);
      if (state.sortField && validAggregateSortFields.has(state.sortField)) {
        parts.push(`sort ${state.sortField} ${state.sortDir}`);
      } else if (state.useTimeBucket) {
        parts.push("sort bin asc");
      } else if (aggregateExpressions.length > 0) {
        parts.push(`sort ${aggregateExpressions[0].alias} desc`);
      }
    }
  } else if (state.sortField && !state.hasPreservedSort) {
    parts.push(`sort ${requireIdentifier(state.sortField)} ${state.sortDir}`);
  }

  for (const clause of postSummarizePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  if (state.limit > 0) parts.push(`take ${Math.min(Math.max(1, Math.trunc(state.limit)), 10_000)}`);

  for (const clause of tailPreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  return parts.join(" | ");
}

const AGGREGATE_FUNCTIONS = new Set<AggregateFunction>([
  "count", "p50", "p95", "p99", "avg", "sum", "min", "max", "dcount",
]);

/** Split on a delimiter only at top level (never inside a literal, comment, or brackets). */
function splitTopLevel(text: string, delimiter: "|" | ","): string[] {
  return splitTopLevelByDelimiter(text, delimiter);
}

function findTopLevelKeyword(text: string, keyword: string): number {
  return findTopLevelWord(text, keyword);
}

function splitByKeyword(text: string, keyword: string): string[] {
  const parts: string[] = [];
  let rest = text;
  let index = findTopLevelKeyword(rest, keyword);
  while (index >= 0) {
    parts.push(rest.slice(0, index));
    rest = rest.slice(index + keyword.length);
    index = findTopLevelKeyword(rest, keyword);
  }
  parts.push(rest);
  return parts;
}

/** Strip `#` line comments outside quoted string literals (matching `lql/src/lexer.rs`). */
function stripLqlComments(query: string): string {
  let result = "";
  let quote: string | null = null;
  let escaped = false;
  let inComment = false;

  for (let i = 0; i < query.length; i += 1) {
    const char = query[i];
    if (inComment) {
      if (char === "\n") {
        inComment = false;
        result += char;
      }
      continue;
    }
    if (quote) {
      result += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      result += char;
      continue;
    }
    if (char === "#") {
      inComment = true;
      continue;
    }
    result += char;
  }
  return result;
}

/** Reverse of `lqlStringLiteral`: decode escapes matching `lql/src/lexer.rs`. */
function unquoteLqlLiteral(raw: string): string {
  const value = raw.trim();
  if (value.length < 2 || (value[0] !== '"' && value[0] !== "'") || value[value.length - 1] !== value[0]) {
    return value;
  }
  const body = value.slice(1, -1);
  let result = "";
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char !== "\\" || i === body.length - 1) { result += char; continue; }
    const next = body[i + 1];
    i += 1;
    if (next === "n") result += "\n";
    else if (next === "t") result += "\t";
    else if (next === "\\" || next === '"' || next === "'") result += next;
    else result += `\\${next}`;
  }
  return result;
}

function stripLineComments(text: string): string {
  return stripLqlLineComments(text);
}

function isSimpleScalarValue(value: string): boolean {
  if (!value) return false;
  const tokens = scanLql(value).filter((t) => t.type !== "whitespace");
  if (tokens.length === 0) return false;
  if (value[0] === '"' || value[0] === "'") {
    return tokens.length === 1 && tokens[0].type === "string" && tokens[0].terminated === true;
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (
      token.type === "or" ||
      token.type === "open-bracket" ||
      token.type === "close-bracket"
    ) {
      return false;
    }
    if (
      token.type === "other" &&
      token.text === "&" &&
      tokens[i + 1]?.type === "other" &&
      tokens[i + 1]?.text === "&"
    ) {
      return false;
    }
    if (
      token.type === "word" &&
      (token.text.toLowerCase() === "and" || token.text.toLowerCase() === "or")
    ) {
      return false;
    }
  }
  return true;
}
function parseWherePredicates(
  fullStage: string,
  predicates: string,
  state: ParsedVisualQueryState,
  nextId: () => string,
  addPreserved: (raw: string, placement: PreservedClausePlacement) => void,
  seenSummarize: boolean,
): void {
  const placement: PreservedClausePlacement = seenSummarize ? "post-summarize" : "where";
  const trimmedBody = predicates.trim();
  if (!trimmedBody) return;

  // Post-summarize filters or filters containing top-level `or` must be kept
  // verbatim to preserve boolean precedence and pipeline ordering.
  if (seenSummarize || findTopLevelKeyword(trimmedBody, "or") >= 0) {
    addPreserved(fullStage, placement);
    return;
  }

  for (const part of splitByKeyword(trimmedBody, "and")) {
    const text = part.trim();
    if (!text) continue;

    const ago = text.match(/^timestamp\s*>=\s*ago\(\s*(\d+(?:ms|s|m|h|d|w))\s*\)$/i);
    if (ago) { state.timePreset = ago[1]; continue; }

    const comparison = text.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*(>=|<=|!=|=(?![=~])|>|<|contains)\s*(.+)$/i);
    if (!comparison) {
      addPreserved(`where ${text}`, placement);
      continue;
    }
    const operator = comparison[2].toLowerCase() as QueryOperator;
    if (!QUERY_OPERATORS.has(operator)) {
      addPreserved(`where ${text}`, placement);
      continue;
    }
    const rawValue = comparison[3].trim();
    // The builder only models one scalar comparison per filter. Preserve
    // compound expressions, function calls, or unterminated literals verbatim.
    if (!isSimpleScalarValue(rawValue)) {
      addPreserved(`where ${text}`, placement);
      continue;
    }
    const unquoted = unquoteLqlLiteral(rawValue);
    const isExplicitEmptyString =
      (rawValue === '""' || rawValue === "''") && unquoted === "";
    state.filters.push({
      id: nextId(),
      field: comparison[1],
      operator,
      value: unquoted,
      ...(isExplicitEmptyString ? { allowEmptyValue: true } : {}),
    });
  }
}

function parseSummarizeClause(
  body: string,
  state: ParsedVisualQueryState,
  nextId: () => string,
  addPreserved: (raw: string, placement: PreservedClausePlacement) => void,
): void {
  const byIndex = findTopLevelKeyword(body, "by");
  const aggregatePart = byIndex >= 0 ? body.slice(0, byIndex) : body;
  const groupPart = byIndex >= 0 ? body.slice(byIndex + 2) : "";

  const aggregates: VisualQueryAggregate[] = [];
  const preservedAggregates: string[] = [];
  for (const expression of splitTopLevel(aggregatePart, ",")) {
    const trimmedExpr = expression.trim();
    if (!trimmedExpr) continue;
    const match = trimmedExpr.match(
      /^(?:([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*([^()]*)\s*\)$/,
    );
    if (!match) {
      preservedAggregates.push(trimmedExpr);
      addPreserved(`summarize ${trimmedExpr}`, "inline");
      continue;
    }
    const rawAlias = match[1]?.trim();
    const fn = match[2].toLowerCase() as AggregateFunction;
    if (!AGGREGATE_FUNCTIONS.has(fn)) {
      preservedAggregates.push(trimmedExpr);
      addPreserved(`summarize ${trimmedExpr}`, "inline");
      continue;
    }
    const field = match[3].trim();
    if ((fn === "count" && field !== "") || (fn !== "count" && !isLqlIdentifier(field))) {
      preservedAggregates.push(trimmedExpr);
      addPreserved(`summarize ${trimmedExpr}`, "inline");
      continue;
    }
    const validAlias =
      rawAlias && isLqlIdentifier(rawAlias) && !RESERVED_ALIAS.has(rawAlias.toLowerCase())
        ? rawAlias
        : undefined;
    aggregates.push({
      id: nextId(),
      fn,
      field: fn === "count" ? "" : field,
      ...(validAlias ? { alias: validAlias } : {}),
    });
  }
  if (aggregates.length === 0 && preservedAggregates.length === 0) {
    aggregates.push({ id: "1", fn: "count", field: "" });
  }
  state.aggregates = aggregates;
  if (preservedAggregates.length > 0) {
    state.preservedAggregates = preservedAggregates;
  }
  state.isAggregate = true;

  state.groupByField = "";
  const extraGroups: string[] = [];
  for (const group of splitTopLevel(groupPart, ",")) {
    const text = group.trim();
    if (!text) continue;
    const bin = text.match(/^bin\s*\(\s*timestamp\s*,\s*(\d+(?:ms|s|m|h|d|w))\s*\)$/i);
    if (bin) { state.useTimeBucket = true; state.timeBucket = bin[1]; continue; }
    if (!state.groupByField && isLqlIdentifier(text)) {
      state.groupByField = text;
    } else {
      extraGroups.push(text);
    }
  }
  if (extraGroups.length > 0) {
    state.extraGroupByFields = extraGroups;
    addPreserved(`by ${extraGroups.join(", ")}`, "inline");
  }
}

/**
 * Rehydrate the visual builder state from an LQL string.
 *
 * The visual builder models a structured subset of LQL and preserves all
 * unsupported predicates, aliases, secondary group-by keys, and advanced
 * pipeline stages in `preservedClauses` so Apply never drops them. The
 * function is total: malformed input falls back to safe defaults instead
 * of throwing, so opening the builder can never break a tab.
 */
export function parseVisualLql(query?: string | null): ParsedVisualQueryState {
  const state: ParsedVisualQueryState = {
    source: "events",
    timePreset: "1h",
    filters: [],
    isAggregate: false,
    aggregates: [{ id: "1", fn: "count", field: "" }],
    groupByField: "service",
    timeBucket: "5m",
    useTimeBucket: false,
    sortField: "timestamp",
    sortDir: "desc",
    limit: 100,
    preservedClauses: [],
  };
  if (!query || !query.trim()) return state;

  // An explicit query with no `ago(...)` clause has no time window. Using
  // "all" keeps it intact when buildVisualLql re-serializes it on Apply.
  state.timePreset = "all";

  let filterSeq = 0;
  let aggregateSeq = 0;
  let preservedSeq = 0;
  let seenSummarize = false;
  let seenLimit = false;

  const addPreserved = (raw: string, placement: PreservedClausePlacement) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    state.preservedClauses.push({
      id: `raw-${(preservedSeq += 1)}`,
      raw: trimmed,
      placement,
    });
  };

  const uncommented = stripLqlComments(query);
  for (const clause of splitTopLevel(uncommented, "|")) {
    const text = clause.trim();
    if (!text) continue;

    const from = text.match(/^from\s+([A-Za-z_][A-Za-z0-9_.]*)$/i);
    if (from) { state.source = from[1]; continue; }

    if (/^where\b/i.test(text)) {
      parseWherePredicates(
        text,
        text.slice(5),
        state,
        () => String((filterSeq += 1)),
        addPreserved,
        seenSummarize,
      );
      continue;
    }

    if (/^summarize\b/i.test(text) && !seenSummarize) {
      parseSummarizeClause(
        text.slice("summarize".length),
        state,
        () => String((aggregateSeq += 1)),
        addPreserved,
      );
      seenSummarize = true;
      continue;
    }

    const sort = text.match(/^(?:sort|order)\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s+(asc|desc))?$/i);
    if (sort && !RESERVED_ALIAS.has(sort[1].toLowerCase())) {
      if (isLqlIdentifier(sort[1])) state.sortField = sort[1];
      if (sort[2]) state.sortDir = sort[2].toLowerCase() as "asc" | "desc";
      continue;
    }

    if (/^sort\b/i.test(text)) {
      state.hasPreservedSort = true;
      addPreserved(text, seenLimit ? "tail" : "post-summarize");
      continue;
    }

    const take = text.match(/^(?:take|limit)\s+(\d+)$/i);
    if (take) {
      state.limit = Math.min(10_000, Math.max(1, Math.trunc(Number(take[1]))));
      seenLimit = true;
      continue;
    }

    // Preserve any other pipeline stages (extend, project, distinct, top,
    // offset, timeseries, secondary summarize, etc.) in order.
    const placement: PreservedClausePlacement = seenLimit
      ? "tail"
      : seenSummarize
      ? "post-summarize"
      : "pre-summarize";
    addPreserved(text, placement);
  }
  return state;
}

/**
 * Strip single- and double-quoted LQL string literals from a clause so
 * identifier matching cannot be fooled by `"timestamp"` inside a string value.
 */
function stripStringLiterals(text: string): string {
  let result = "";
  let quote: string | null = null;
  let escaped = false;
  for (const char of text) {
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      result += " ";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      result += " ";
      continue;
    }
    result += char;
  }
  return result;
}

/**
 * Return true when an LQL pipeline already contains an explicit `timestamp`
 * predicate inside a `where` stage (ignoring `timestamp` in `sort`, `project`,
 * `bin(timestamp, ...)`, quoted literals, or dotted paths like `attrs.timestamp`).
 */
export function hasExplicitTimestampPredicate(query: string): boolean {
  if (!query || !query.trim()) return false;
  for (const stage of splitTopLevel(query, "|")) {
    const cleaned = stage.replace(/^\/\/.*$/gm, "").trim();
    if (!/^where\b/i.test(cleaned)) continue;
    const body = stripStringLiterals(cleaned.slice(5));
    if (/(?<![.\w])timestamp(?![.\w])/i.test(body)) {
      return true;
    }
  }
  return false;
}

export interface ScopedLqlQuery {
  query: string;
  parameters: Record<string, { type?: string; value: unknown }>;
  applied: boolean;
}

/**
 * Inject the active global time range into an LQL query at execution time
 * without mutating the editor text.
 *
 * - Skips injection when the query is empty, does not start with `from ...`,
 *   or already filters on `timestamp` in a `where` stage.
 * - Relative ranges inject `where timestamp >= ago(<preset>)` immediately
 *   after the `from <source>` stage.
 * - Absolute ranges validate `from < to`, inject parameterized
 *   `where timestamp >= $time_from and timestamp <= $time_to`, and bind
 *   typed LQL `timestamp` parameters.
 */
export function applyTimeRangeToLql(
  query: string,
  timeRange: TimeRange,
  existingParameters: Record<string, { type?: string; value: unknown }> = {},
): ScopedLqlQuery {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query, parameters: existingParameters, applied: false };
  }

  const stages = splitTopLevel(trimmed, "|");
  const firstStageClean = stages[0]?.replace(/^\/\/.*$/gm, "").trim() ?? "";
  if (!/^from\s+[A-Za-z_][A-Za-z0-9_.]*$/i.test(firstStageClean)) {
    return { query, parameters: existingParameters, applied: false };
  }

  if (hasExplicitTimestampPredicate(trimmed)) {
    return { query, parameters: existingParameters, applied: false };
  }

  let timeClause: string;
  let parameters: Record<string, { type?: string; value: unknown }> = existingParameters;

  if (timeRange.type === "relative") {
    const validatedRange = requireLqlDuration(timeRange.preset);
    timeClause = `where timestamp >= ago(${validatedRange})`;
  } else {
    if (!isValidAbsoluteRange(timeRange.from, timeRange.to)) {
      throw new Error("Absolute time range start must precede end");
    }
    const fromIso = parseUtcInput(timeRange.from)!;
    const toIso = parseUtcInput(timeRange.to)!;
    timeClause = "where timestamp >= $time_from and timestamp <= $time_to";
    parameters = {
      ...existingParameters,
      time_from: { type: "timestamp", value: fromIso },
      time_to: { type: "timestamp", value: toIso },
    };
  }

  const normalizedStages = stages.map((stage) => stage.trim());
  const scopedStages = [normalizedStages[0], timeClause, ...normalizedStages.slice(1)];
  return {
    query: scopedStages.join(" | "),
    parameters,
    applied: true,
  };
}
