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
  /**
   * True when the parsed value came from an explicitly quoted LQL string
   * literal whose unquoted content looks numeric (e.g. `"01234"`, `"500"`,
   * `" 1 "`), so re-serialization keeps it quoted instead of emitting a number.
   */
  quoted?: boolean;
}

export interface VisualQueryAggregate {
  id: string;
  fn: AggregateFunction;
  field: string;
  alias?: string;
  /** True when the parsed aggregate had no explicit `alias =` prefix. */
  unaliased?: boolean;
}

export type PreservedClausePlacement = "where" | "pre-summarize" | "post-summarize" | "tail" | "inline";

export interface PreservedLqlClause {
  id: string;
  raw: string;
  placement: PreservedClausePlacement;
}

export type VisualQueryStageSlot =
  | { kind: "timePreset" }
  | { kind: "filter"; id: string }
  | { kind: "summarize" }
  | { kind: "sort" }
  | { kind: "limit" }
  | { kind: "preserved"; id: string };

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
  /** Original pipeline stage sequence captured by `parseVisualLql` so dependent stages are never reordered. */
  stageOrder?: VisualQueryStageSlot[];
  /** True when the parsed query omitted an explicit `sort` stage. */
  omitDefaultSort?: boolean;
  /** True when the parsed query omitted an explicit `take`/`limit` stage. */
  omitDefaultLimit?: boolean;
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

const TRAILING_POST_STAGE = /^(?:sort|limit|take)\b/i;

function stripLeadingComments(stage: string): string {
  return stage.replace(/^\/\/.*$/gm, "").trim();
}

function insertStageBeforeTrailingPostStages(query: string, stage: string): string {
  const trimmed = query.trim();
  const stages = trimmed
    ? splitTopLevel(trimmed, "|")
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0)
    : ["from events"];

  if (stages.length === 0) {
    stages.push("from events");
  }

  let insertIndex = stages.length;
  while (insertIndex > 1 && TRAILING_POST_STAGE.test(stripLeadingComments(stages[insertIndex - 1]))) {
    insertIndex -= 1;
  }

  return [...stages.slice(0, insertIndex), stage, ...stages.slice(insertIndex)].join(" | ");
}

/**
 * Insert a validated `summarize count() by <field>` stage before any trailing
 * `sort`, `limit`, or `take` stages.
 */
export function insertLqlSummarizeStage(query: string, field: string): string {
  const summarizeStage = buildLqlCountBy(field);
  return insertStageBeforeTrailingPostStages(query, summarizeStage);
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
export function insertLqlWhereStage(query: string, whereClause: string): string;
export function insertLqlWhereStage(
  query: string,
  field: string,
  operator: QueryOperator,
  value: string,
): string;
export function insertLqlWhereStage(
  query: string,
  whereClauseOrField: string,
  operator?: QueryOperator,
  value?: string,
): string {
  const clause =
    operator !== undefined && value !== undefined
      ? buildLqlWhere(whereClauseOrField, operator, value).trim()
      : whereClauseOrField.trim();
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

function renderVisualFilterClause(filter: VisualQueryFilter): string | null {
  if (filter.value === "" && !filter.allowEmptyValue) return null;
  const field = requireIdentifier(filter.field);
  const operator = requireOperator(filter.operator);
  const renderedValue =
    operator === "contains" || filter.quoted
      ? lqlStringLiteral(filter.value)
      : lqlValue(filter.value);
  return `where ${field} ${operator} ${renderedValue}`;
}

interface RenderedSummarizeResult {
  clause: string;
  validSortFields: Set<string>;
  firstAlias: string | null;
}

function renderVisualSummarizeStage(state: VisualQueryState): RenderedSummarizeResult {
  const aliases = new Map<string, number>();
  const aggregateExpressions = state.aggregates.map((aggregate) => {
    const field = aggregate.fn === "count" ? "" : requireIdentifier(aggregate.field || "duration_ms");
    const expression = aggregate.fn === "count" ? "count()" : `${aggregate.fn}(${field})`;
    if (aggregate.unaliased && !aggregate.alias) {
      return { expression, alias: aggregate.fn };
    }
    const baseAlias = aggregate.alias
      ? requireAlias(aggregate.alias)
      : aggregate.fn === "count"
      ? "event_count"
      : `${aggregate.fn}_${field.replace(/\./g, "_")}`;
    const occurrence = (aliases.get(baseAlias) ?? 0) + 1;
    aliases.set(baseAlias, occurrence);
    const alias = occurrence === 1 ? baseAlias : `${baseAlias}_${occurrence}`;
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
  const clause = `summarize ${allAggExpressions.join(", ")}${groups.length ? ` by ${groups.join(", ")}` : ""}`;

  const validSortFields = new Set<string>([
    ...(state.useTimeBucket ? ["bin"] : []),
    ...aggregateExpressions.map(({ alias }) => alias),
    ...(state.groupByField ? [state.groupByField] : []),
    ...(state.extraGroupByFields ?? []).filter(isLqlIdentifier),
  ]);
  const firstAlias = aggregateExpressions.length > 0 ? aggregateExpressions[0].alias : null;

  return { clause, validSortFields, firstAlias };
}

function renderVisualSortStage(
  state: VisualQueryState,
  summarizeInfo: RenderedSummarizeResult | null,
): string | null {
  if (state.hasPreservedSort || state.omitDefaultSort) return null;
  if (state.isAggregate) {
    if (state.sortField && summarizeInfo?.validSortFields.has(state.sortField)) {
      return `sort ${state.sortField} ${state.sortDir}`;
    }
    if (state.useTimeBucket) {
      return "sort bin asc";
    }
    if (summarizeInfo?.firstAlias) {
      return `sort ${summarizeInfo.firstAlias} desc`;
    }
    return null;
  }
  if (state.sortField) {
    return `sort ${requireIdentifier(state.sortField)} ${state.sortDir}`;
  }
  return null;
}

export function buildVisualLql(state: VisualQueryState): string {
  const fromClause = `from ${requireIdentifier(state.source)}`;
  const timeClause =
    state.timePreset && state.timePreset !== "all"
      ? (() => {
          if (!DURATION.test(state.timePreset)) {
            throw new Error(`invalid LQL duration: ${state.timePreset}`);
          }
          return `where timestamp >= ago(${state.timePreset})`;
        })()
      : null;
  const limitClause =
    state.limit > 0 && !state.omitDefaultLimit
      ? `take ${Math.min(Math.max(1, Math.trunc(state.limit)), 10_000)}`
      : null;
  const summarizeInfo = state.isAggregate ? renderVisualSummarizeStage(state) : null;
  const sortClause = renderVisualSortStage(state, summarizeInfo);

  // When `stageOrder` is present (from `parseVisualLql`), emit stages in their
  // original pipeline sequence so dependent stages (e.g. `extend` -> `where`,
  // `summarize` -> `project` -> `sort`, `take` -> `where`) are never reordered.
  if (state.stageOrder && state.stageOrder.length > 0) {
    const filtersById = new Map(state.filters.map((f) => [f.id, f]));
    const preservedById = new Map((state.preservedClauses ?? []).map((c) => [c.id, c]));
    const emittedFilterIds = new Set<string>();
    const emittedPreservedIds = new Set<string>();
    let emittedTimePreset = false;
    let emittedSummarize = false;
    let emittedSort = false;
    let emittedLimit = false;

    const parts: string[] = [fromClause];
    let newFilterInsertIndex = 1;
    let passedFilterZone = false;
    let firstSortOrLimitIndex = -1;
    let firstLimitIndex = -1;

    for (const slot of state.stageOrder) {
      if (slot.kind === "timePreset") {
        emittedTimePreset = true;
        if (timeClause) {
          parts.push(timeClause);
          if (!passedFilterZone) newFilterInsertIndex = parts.length;
        }
        continue;
      }
      if (slot.kind === "filter") {
        emittedFilterIds.add(slot.id);
        const filter = filtersById.get(slot.id);
        const rendered = filter ? renderVisualFilterClause(filter) : null;
        if (rendered) {
          parts.push(rendered);
          if (!passedFilterZone) newFilterInsertIndex = parts.length;
        }
        continue;
      }
      if (slot.kind === "preserved") {
        emittedPreservedIds.add(slot.id);
        const clause = preservedById.get(slot.id);
        if (!clause || clause.placement === "inline") continue;
        const trimmed = clause.raw.trim();
        if (!trimmed) continue;
        const isLeadingWhere = clause.placement === "where" && !passedFilterZone;
        if (!isLeadingWhere) passedFilterZone = true;
        parts.push(trimmed);
        if (isLeadingWhere) newFilterInsertIndex = parts.length;
        continue;
      }
      if (slot.kind === "summarize") {
        passedFilterZone = true;
        emittedSummarize = true;
        if (summarizeInfo) parts.push(summarizeInfo.clause);
        continue;
      }
      if (slot.kind === "sort") {
        passedFilterZone = true;
        emittedSort = true;
        if (sortClause) {
          if (firstSortOrLimitIndex === -1) firstSortOrLimitIndex = parts.length;
          parts.push(sortClause);
        }
        continue;
      }
      if (slot.kind === "limit") {
        passedFilterZone = true;
        emittedLimit = true;
        if (limitClause) {
          if (firstSortOrLimitIndex === -1) firstSortOrLimitIndex = parts.length;
          if (firstLimitIndex === -1) firstLimitIndex = parts.length;
          parts.push(limitClause);
        }
      }
    }

    // Insert any newly added filters or newly enabled timePreset/summarize/sort/limit
    // at safe pipeline positions without disturbing existing stage order.
    let offset = 0;
    if (!emittedTimePreset && timeClause) {
      parts.splice(1, 0, timeClause);
      offset += 1;
    }

    const newFilters: string[] = [];
    for (const filter of state.filters) {
      if (emittedFilterIds.has(filter.id)) continue;
      const rendered = renderVisualFilterClause(filter);
      if (rendered) newFilters.push(rendered);
    }
    if (newFilters.length > 0) {
      const insertAt = newFilterInsertIndex + offset;
      parts.splice(insertAt, 0, ...newFilters);
      offset += newFilters.length;
    }

    if (summarizeInfo && !emittedSummarize) {
      const insertAt =
        firstSortOrLimitIndex >= 0 ? firstSortOrLimitIndex + offset : parts.length;
      parts.splice(insertAt, 0, summarizeInfo.clause);
      offset += 1;
    }

    if (sortClause && !emittedSort) {
      const insertAt = firstLimitIndex >= 0 ? firstLimitIndex + offset : parts.length;
      parts.splice(insertAt, 0, sortClause);
    }

    if (limitClause && !emittedLimit) {
      parts.push(limitClause);
    }

    // Append any preserved clauses not tracked in stageOrder (e.g. caller-constructed).
    for (const clause of state.preservedClauses ?? []) {
      if (emittedPreservedIds.has(clause.id) || clause.placement === "inline") continue;
      const trimmed = clause.raw.trim();
      if (trimmed) parts.push(trimmed);
    }

    return parts.join(" | ");
  }

  const parts = [fromClause];
  const preserved = state.preservedClauses ?? [];
  const wherePreserved = preserved.filter((c) => c.placement === "where");
  const preSummarizePreserved = preserved.filter((c) => c.placement === "pre-summarize");
  const postSummarizePreserved = preserved.filter((c) => c.placement === "post-summarize");
  const tailPreserved = preserved.filter((c) => c.placement === "tail");

  if (timeClause) parts.push(timeClause);

  for (const clause of wherePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  for (const filter of state.filters) {
    const rendered = renderVisualFilterClause(filter);
    if (rendered) parts.push(rendered);
  }

  for (const clause of preSummarizePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  if (summarizeInfo) {
    parts.push(summarizeInfo.clause);
  }

  if (sortClause) {
    parts.push(sortClause);
  }

  for (const clause of postSummarizePreserved) {
    if (clause.raw.trim()) parts.push(clause.raw.trim());
  }

  if (limitClause) parts.push(limitClause);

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
  addPreserved: (raw: string, placement: PreservedClausePlacement) => string | null,
  pushSlot: (slot: VisualQueryStageSlot) => void,
  context: {
    seenSummarize: boolean;
    seenLimit: boolean;
    seenRowBoundary: boolean;
    hasTimePreset: boolean;
    markTimePreset: () => void;
  },
): void {
  const placement: PreservedClausePlacement = context.seenLimit
    ? "tail"
    : context.seenSummarize
    ? "post-summarize"
    : "where";
  const trimmedBody = predicates.trim();
  if (!trimmedBody) return;

  // Post-summarize, post-limit, post-row-boundary filters (e.g. after `take`,
  // `sort`, `project`, `distinct`, `top`, `offset`), or filters containing
  // top-level `or` must be kept verbatim to preserve semantics and ordering.
  if (
    context.seenSummarize ||
    context.seenLimit ||
    context.seenRowBoundary ||
    findTopLevelKeyword(trimmedBody, "or") >= 0
  ) {
    const id = addPreserved(fullStage, placement);
    if (id) pushSlot({ kind: "preserved", id });
    return;
  }

  for (const part of splitByKeyword(trimmedBody, "and")) {
    const text = part.trim();
    if (!text) continue;

    const ago = text.match(/^timestamp\s*>=\s*ago\(\s*(\d+(?:ms|s|m|h|d|w))\s*\)$/i);
    if (ago && !context.hasTimePreset) {
      state.timePreset = ago[1];
      context.markTimePreset();
      pushSlot({ kind: "timePreset" });
      continue;
    }

    const comparison = text.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*(>=|<=|!=|=(?![=~])|>|<|contains)\s*(.+)$/i);
    if (!comparison) {
      const id = addPreserved(`where ${text}`, placement);
      if (id) pushSlot({ kind: "preserved", id });
      continue;
    }
    const operator = comparison[2].toLowerCase() as QueryOperator;
    if (!QUERY_OPERATORS.has(operator)) {
      const id = addPreserved(`where ${text}`, placement);
      if (id) pushSlot({ kind: "preserved", id });
      continue;
    }
    const rawValue = comparison[3].trim();
    // The builder only models one scalar comparison per filter. Preserve
    // compound expressions, function calls, or unterminated literals verbatim.
    if (!isSimpleScalarValue(rawValue)) {
      const id = addPreserved(`where ${text}`, placement);
      if (id) pushSlot({ kind: "preserved", id });
      continue;
    }
    const wasQuoted = rawValue.startsWith('"') || rawValue.startsWith("'");
    // Unquoted non-numeric literals (e.g. true/false/null/field identifiers)
    // would be re-emitted as quoted strings by buildVisualLql; keep them raw.
    if (!wasQuoted && !NUMBER.test(rawValue)) {
      const id = addPreserved(`where ${text}`, placement);
      if (id) pushSlot({ kind: "preserved", id });
      continue;
    }
    const unquoted = unquoteLqlLiteral(rawValue);
    const isExplicitEmptyString =
      (rawValue === '""' || rawValue === "''") && unquoted === "";
    const preserveQuoted = wasQuoted && NUMBER.test(unquoted.trim());
    const id = nextId();
    state.filters.push({
      id,
      field: comparison[1],
      operator,
      value: unquoted,
      ...(isExplicitEmptyString ? { allowEmptyValue: true } : {}),
      ...(preserveQuoted ? { quoted: true } : {}),
    });
    pushSlot({ kind: "filter", id });
  }
}

function parseSummarizeClause(
  body: string,
  state: ParsedVisualQueryState,
  nextId: () => string,
  addPreserved: (raw: string, placement: PreservedClausePlacement) => string | null,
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
      ...(validAlias ? { alias: validAlias } : { unaliased: true }),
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
 * pipeline stages in `preservedClauses` (with exact sequence in `stageOrder`)
 * so Apply never drops or reorders dependent stages. The function is total:
 * malformed input falls back to safe defaults instead of throwing, so opening
 * the builder can never break a tab.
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
  let seenFrom = false;
  let seenSummarize = false;
  let seenSort = false;
  let seenLimit = false;
  let seenRowBoundary = false;
  let seenTransformAfterSummarize = false;
  let hasTimePreset = false;
  const stageOrder: VisualQueryStageSlot[] = [];

  const addPreserved = (raw: string, placement: PreservedClausePlacement): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const id = `raw-${(preservedSeq += 1)}`;
    state.preservedClauses.push({
      id,
      raw: trimmed,
      placement,
    });
    return id;
  };
  const pushSlot = (slot: VisualQueryStageSlot) => {
    stageOrder.push(slot);
  };

  const uncommented = stripLqlComments(query);
  for (const clause of splitTopLevel(uncommented, "|")) {
    const text = clause.trim();
    if (!text) continue;

    const from = text.match(/^from\s+([A-Za-z_][A-Za-z0-9_.]*)$/i);
    if (from && !seenFrom) {
      state.source = from[1];
      seenFrom = true;
      continue;
    }

    if (/^where\b/i.test(text)) {
      parseWherePredicates(
        text,
        text.slice(5),
        state,
        () => String((filterSeq += 1)),
        addPreserved,
        pushSlot,
        {
          seenSummarize,
          seenLimit,
          seenRowBoundary,
          hasTimePreset,
          markTimePreset: () => {
            hasTimePreset = true;
          },
        },
      );
      continue;
    }

    if (/^summarize\b/i.test(text) && !seenSummarize && !seenLimit) {
      parseSummarizeClause(
        text.slice("summarize".length),
        state,
        () => String((aggregateSeq += 1)),
        addPreserved,
      );
      seenSummarize = true;
      seenRowBoundary = true;
      pushSlot({ kind: "summarize" });
      continue;
    }

    const sort = text.match(/^(?:sort|order)\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s+(asc|desc))?$/i);
    if (
      sort &&
      !RESERVED_ALIAS.has(sort[1].toLowerCase()) &&
      !seenSort &&
      !seenLimit &&
      !seenTransformAfterSummarize
    ) {
      const candidateField = sort[1];
      const validForSummarize =
        !seenSummarize ||
        (state.useTimeBucket && candidateField === "bin") ||
        state.groupByField === candidateField ||
        (state.extraGroupByFields ?? []).includes(candidateField) ||
        state.aggregates.some((agg) => (agg.alias ?? agg.fn) === candidateField);
      if (validForSummarize) {
        if (isLqlIdentifier(candidateField)) state.sortField = candidateField;
        if (sort[2]) state.sortDir = sort[2].toLowerCase() as "asc" | "desc";
        seenSort = true;
        seenRowBoundary = true;
        pushSlot({ kind: "sort" });
        continue;
      }
    }

    if (/^(?:sort|order)\b/i.test(text)) {
      if (!seenSort) {
        state.hasPreservedSort = true;
      }
      const id = addPreserved(text, seenLimit ? "tail" : "post-summarize");
      if (id) pushSlot({ kind: "preserved", id });
      seenRowBoundary = true;
      continue;
    }

    const take = text.match(/^(?:take|limit)\s+(\d+)$/i);
    if (take && !seenLimit) {
      state.limit = Math.min(10_000, Math.max(1, Math.trunc(Number(take[1]))));
      seenLimit = true;
      seenRowBoundary = true;
      pushSlot({ kind: "limit" });
      continue;
    }

    // Preserve any other pipeline stages (extend, project, distinct, top,
    // offset, timeseries, secondary summarize/take, etc.) in exact order.
    const placement: PreservedClausePlacement = seenLimit
      ? "tail"
      : seenSummarize
      ? "post-summarize"
      : "pre-summarize";
    const id = addPreserved(text, placement);
    if (id) pushSlot({ kind: "preserved", id });
    const stageKeyword = getStageKeyword(text);
    if (seenSummarize) {
      seenTransformAfterSummarize = true;
    }
    if (stageKeyword !== "extend") {
      seenRowBoundary = true;
    }
  }

  state.stageOrder = stageOrder;
  if (!seenSort && !state.hasPreservedSort) {
    state.omitDefaultSort = true;
  }
  if (!seenLimit) {
    state.omitDefaultLimit = true;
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
