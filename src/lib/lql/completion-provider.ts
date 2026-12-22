import type * as MonacoType from "monaco-editor";
import { LQL_LANGUAGE_ID } from "./monaco-lql";
import { isLqlIdentifier } from "./query-contract";
import {
  LQL_MANIFEST,
  type LqlAliasEntry,
  type LqlArity,
  type LqlCanonicalFieldManifest,
  type LqlFunctionManifest,
  type LqlReturnType,
} from "./lql-manifest.generated";
import {
  analyzeLqlCompletionContext,
  LQL_DATA_SOURCES,
  LQL_STAGE_KEYWORDS,
} from "./completion-context";
import { getKnownFields } from "./wasm-client";
import {
  attachLqlCustomAttributes,
  getModelCustomAttributes,
  registerModelCustomAttributes,
  type LqlCustomAttributesAccessor,
} from "./completion-scope";

export {
  attachLqlCustomAttributes,
  registerModelCustomAttributes,
  type LqlCustomAttributesAccessor,
};

let isCompletionProviderRegistered = false;
let isHoverProviderRegistered = false;
let fallbackCustomAttributesAccessor: LqlCustomAttributesAccessor | null = null;
const modelCustomAttributesGetters = new Map<string, () => string[]>();

export function registerLqlModelCustomAttributes(
  modelUri: string,
  getCustomAttributes: () => string[]
): void {
  modelCustomAttributesGetters.set(modelUri, getCustomAttributes);
}

export function unregisterLqlModelCustomAttributes(modelUri: string): void {
  modelCustomAttributesGetters.delete(modelUri);
}

const VALUE_KEYWORDS = new Set(["true", "false", "null"]);
const SORT_DIR_KEYWORDS = new Set(["asc", "desc", "nulls"]);
const WHERE_EXTRA_OPERATORS = new Set(["in", "between"]);
const ALL_COMPARISON_OPERATORS = ["=", "!=", ">", "<", ">=", "<=", "=~", "!~"] as const;
const FIELD_IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;
const OPERATOR_TOKEN_SET = new Set<string>([
  ...LQL_MANIFEST.operators.infix,
  ...ALL_COMPARISON_OPERATORS,
  "in",
  "between",
  ...LQL_MANIFEST.aliases
    .filter((a) => a.category === "operator")
    .map((a) => a.alias.toLowerCase()),
]);

export type LqlCompletionContext =
  | "start"
  | "stage"
  | "source"
  | "field"
  | "operator"
  | "value"
  | "logical"
  | "aggregate"
  | "summarize_after_expr"
  | "sort_direction"
  | "string"
  | "all";

function stripCommentsAndMaskStrings(text: string): { masked: string; inString: boolean } {
  let masked = "";
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
        masked += '""';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (i < text.length) masked += "\n";
      continue;
    }
    masked += ch;
  }

  return { masked, inString: quote !== null };
}

function getLastTopLevelStage(text: string): { stage: string; hasPipe: boolean } {
  let depth = 0;
  let lastPipe = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "|" && depth === 0) lastPipe = i;
  }
  if (lastPipe === -1) {
    return { stage: text, hasPipe: false };
  }
  return { stage: text.slice(lastPipe + 1), hasPipe: true };
}

function getParenDepth(text: string): number {
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

/**
 * Determine the syntactic LQL completion context at the cursor from the text
 * preceding the cursor position.
 */
export function detectLqlCompletionContext(textBeforeCursor: string): LqlCompletionContext {
  const { masked, inString } = stripCommentsAndMaskStrings(textBeforeCursor);
  if (inString) return "string";

  const { stage, hasPipe } = getLastTopLevelStage(masked);
  const trimmedStart = stage.trimStart();

  // Empty stage or typing the first keyword of a stage
  if (!trimmedStart || /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmedStart)) {
    return hasPipe ? "stage" : "start";
  }

  const stageMatch = trimmedStart.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+([\s\S]*)$/);
  if (!stageMatch) {
    return hasPipe ? "stage" : "start";
  }

  const stageKw = stageMatch[1].toLowerCase();
  const rest = stageMatch[2];

  if (stageKw === "from") {
    return "source";
  }

  if (stageKw === "summarize") {
    // Check for top-level `by` followed by whitespace
    let depth = 0;
    let byIndex = -1;
    for (let i = 0; i < rest.length; i += 1) {
      const ch = rest[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (depth === 0 && /^by\s/i.test(rest.slice(i)) && (i === 0 || /\s/.test(rest[i - 1]))) {
        byIndex = i;
      }
    }
    if (byIndex >= 0) {
      return "field";
    }
    if (getParenDepth(rest) > 0) {
      return "field";
    }
    // After a completed aggregate expression like `summarize count() ` -> suggest `by` / `as`
    const trimmedRest = rest.replace(/[a-zA-Z0-9_.$]*$/, "").trimEnd();
    if (trimmedRest.endsWith(")")) {
      return "summarize_after_expr";
    }
    return "aggregate";
  }

  if (stageKw === "where") {
    if (getParenDepth(rest) > 0) {
      return "field";
    }
    // Remove a partial identifier currently being typed at the cursor
    const beforeCurrentWord = rest.replace(/[a-zA-Z0-9_.$]*$/, "");
    const tokens =
      beforeCurrentWord
        .trim()
        .match(/""|=~|!~|!=|<=|>=|<|>|=|[(),]|[a-zA-Z_][a-zA-Z0-9_.]*|\d+(?:\.\d+)?(?:ms|s|m|h|d|w)?|\$[a-zA-Z0-9_]+/g) ?? [];

    if (tokens.length === 0) return "field";

    // Look at tokens since the last logical keyword or `(`
    let clauseStart = 0;
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
      const lower = tokens[i].toLowerCase();
      if (lower === "and" || lower === "or" || lower === "not" || tokens[i] === "(") {
        clauseStart = i + 1;
        break;
      }
    }
    const clauseTokens = tokens.slice(clauseStart);
    if (clauseTokens.length === 0) return "field";

    const last = clauseTokens[clauseTokens.length - 1];
    const lastLower = last.toLowerCase();

    if (OPERATOR_TOKEN_SET.has(lastLower)) {
      return "value";
    }
    if (clauseTokens.length === 1 && FIELD_IDENTIFIER_RE.test(last) && !VALUE_KEYWORDS.has(lastLower)) {
      return "operator";
    }
    return "logical";
  }

  if (stageKw === "sort") {
    const afterComma = rest.slice(rest.lastIndexOf(",") + 1);
    const beforeCurrentWord = afterComma.replace(/[a-zA-Z0-9_.$]*$/, "").trim();
    if (!beforeCurrentWord) return "field";
    return "sort_direction";
  }

  if (stageKw === "top") {
    if (/\bby\s+/i.test(rest)) {
      const afterBy = rest.slice(rest.toLowerCase().lastIndexOf("by") + 2);
      const beforeCurrentWord = afterBy.replace(/[a-zA-Z0-9_.$]*$/, "").trim();
      return beforeCurrentWord ? "sort_direction" : "field";
    }
    return "field";
  }

  if (stageKw === "by" || stageKw === "distinct" || stageKw === "project" || stageKw === "extend") {
    return "field";
  }

  return "all";
}

/**
 * Extract valid `attrs.<key>` identifiers from loaded event rows.
 * Applies the same `isLqlIdentifier` filter used by `FacetSidebar` so invalid
 * attribute keys never enter autocomplete suggestions.
 */
export function extractCustomAttributes(
  events: readonly Record<string, unknown>[]
): string[] {
  const found = new Set<string>();
  for (const evt of events) {
    const attrs = evt?.attrs;
    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) continue;
    for (const attrKey of Object.keys(attrs as Record<string, unknown>)) {
      const fullKey = attrKey.startsWith("attrs.") ? attrKey : `attrs.${attrKey}`;
      if (isLqlIdentifier(fullKey)) {
        found.add(fullKey);
      }
    }
  }
  return Array.from(found).sort();
}

const LQL_SYMBOL_OPERATORS = LQL_MANIFEST.operators.comparison.filter(
  (op) => op === "=~" || op === "!~"
);

interface CallableDoc {
  desc: string;
  params?: readonly string[];
  snippetPlaceholders?: readonly string[];
  example: string;
}

const SCALAR_FUNCTION_DOCS: Record<string, CallableDoc> = {
  ago: {
    desc: "Subtracts the given duration from the current time.",
    params: ["duration"],
    snippetPlaceholders: ["1h"],
    example: "where timestamp >= ago(1h)",
  },
  bin: {
    desc: "Rounds values down to an integer multiple of the given bin size.",
    params: ["timestamp", "duration"],
    snippetPlaceholders: ["timestamp", "5m"],
    example: "summarize count() by bin(timestamp, 5m)",
  },
  now: {
    desc: "Returns the current UTC timestamp.",
    params: [],
    example: "where timestamp <= now()",
  },
  coalesce: {
    desc: "Returns the first non-null argument.",
    params: ["expr1", "expr2"],
    example: "extend actor = coalesce(user.id, tenant.id, 'anonymous')",
  },
  if: {
    desc: "Evaluates a condition and returns the true branch or false branch.",
    params: ["condition", "then_expr", "else_expr"],
    example: 'extend is_err = if(status_code >= 500, "yes", "no")',
  },
  isempty: {
    desc: "Returns true when the argument is null or an empty string.",
    params: ["expr"],
    example: "where isempty(error.message)",
  },
  isnotempty: {
    desc: "Returns true when the argument is neither null nor an empty string.",
    params: ["expr"],
    example: "where isnotempty(trace_id)",
  },
  strlen: {
    desc: "Returns the character length of a string expression.",
    params: ["str"],
    example: "where strlen(message) > 120",
  },
  tolower: {
    desc: "Converts a string expression to lowercase.",
    params: ["str"],
    example: 'where tolower(service) = "checkout"',
  },
  toupper: {
    desc: "Converts a string expression to uppercase.",
    params: ["str"],
    example: 'where toupper(http.method) = "POST"',
  },
  trim: {
    desc: "Removes leading and trailing whitespace from a string.",
    params: ["str"],
    example: "extend clean_msg = trim(message)",
  },
  substring: {
    desc: "Extracts a substring starting at the given offset for the given length.",
    params: ["str", "start", "length"],
    snippetPlaceholders: ["field", "0", "10"],
    example: "extend prefix = substring(trace_id, 1, 8)",
  },
  replace: {
    desc: "Replaces occurrences of a target substring with a replacement string.",
    params: ["str", "target", "replacement"],
    snippetPlaceholders: ["field", '"old"', '"new"'],
    example: 'extend normalized = replace(path, "/v1/", "/v2/")',
  },
  split: {
    desc: "Splits a string into an array using the given delimiter.",
    params: ["str", "delimiter"],
    snippetPlaceholders: ["field", '","'],
    example: 'extend parts = split(route, "/")',
  },
  array_length: {
    desc: "Returns the number of elements in an array expression.",
    params: ["array"],
    example: "where array_length(checkpoints) > 0",
  },
  typeof: {
    desc: "Returns the runtime type name of an expression.",
    params: ["expr"],
    example: "extend attr_type = typeof(attrs)",
  },
  to_string: {
    desc: "Casts an expression to a string value.",
    params: ["expr"],
    example: "extend status_text = to_string(status_code)",
  },
  to_int: {
    desc: "Casts an expression to an integer value.",
    params: ["expr"],
    example: "extend ms = to_int(duration_ms)",
  },
  to_float: {
    desc: "Casts an expression to a floating-point value.",
    params: ["expr"],
    example: "extend latency = to_float(duration_ms)",
  },
  abs: {
    desc: "Returns the absolute value of a numeric expression.",
    params: ["number"],
    example: "extend delta = abs(duration_ms)",
  },
  round: {
    desc: "Rounds a numeric expression to the nearest integer or specified decimal places.",
    params: ["number", "digits"],
    example: "extend rounded_ms = round(duration_ms, 2)",
  },
  floor: {
    desc: "Rounds a numeric expression down to the nearest integer.",
    params: ["number"],
    example: "extend whole_ms = floor(duration_ms)",
  },
  ceil: {
    desc: "Rounds a numeric expression up to the nearest integer.",
    params: ["number"],
    example: "extend whole_ms = ceil(duration_ms)",
  },
  log: {
    desc: "Computes the natural logarithm of a numeric expression.",
    params: ["number"],
    example: "extend log_ms = log(duration_ms)",
  },
  sqrt: {
    desc: "Computes the square root of a numeric expression.",
    params: ["number"],
    example: "extend root_ms = sqrt(duration_ms)",
  },
};

interface AggregateDoc {
  desc: string;
  syntax: string;
  arityLabel: string;
  snippet: string;
  example: string;
}

const AGGREGATE_DOCS: Record<string, AggregateDoc> = {
  count: {
    desc: "Returns the number of events in each group.",
    syntax: "count([expr])",
    arityLabel: "0..1 arguments",
    snippet: "count()",
    example: "summarize count() by service",
  },
  sum: {
    desc: "Calculates the sum of a numeric expression across events.",
    syntax: "sum(expr)",
    arityLabel: "1 argument",
    snippet: "sum(${1:field})",
    example: "summarize sum(duration_ms) by service",
  },
  avg: {
    desc: "Calculates the arithmetic average of numeric values.",
    syntax: "avg(expr)",
    arityLabel: "1 argument",
    snippet: "avg(${1:field})",
    example: "summarize avg(duration_ms) by service",
  },
  min: {
    desc: "Returns the minimum value of an expression in each group.",
    syntax: "min(expr)",
    arityLabel: "1 argument",
    snippet: "min(${1:field})",
    example: "summarize min(duration_ms) by service",
  },
  max: {
    desc: "Returns the maximum value of an expression in each group.",
    syntax: "max(expr)",
    arityLabel: "1 argument",
    snippet: "max(${1:field})",
    example: "summarize max(duration_ms) by service",
  },
  p50: {
    desc: "Calculates the 50th percentile (median) of a numeric expression.",
    syntax: "p50(expr)",
    arityLabel: "1 argument",
    snippet: "p50(${1:field})",
    example: "summarize p50(duration_ms) by service",
  },
  p95: {
    desc: "Calculates the 95th percentile of a numeric expression across events.",
    syntax: "p95(expr)",
    arityLabel: "1 argument",
    snippet: "p95(${1:field})",
    example: "summarize p95(duration_ms) by service",
  },
  p99: {
    desc: "Calculates the 99th percentile of a numeric expression across events.",
    syntax: "p99(expr)",
    arityLabel: "1 argument",
    snippet: "p99(${1:field})",
    example: "summarize p99(duration_ms) by route",
  },
  percentile: {
    desc: "Calculates an arbitrary percentile (0-100) of a numeric expression.",
    syntax: "percentile(expr, p)",
    arityLabel: "2 arguments",
    snippet: "percentile(${1:field}, ${2:95})",
    example: "summarize percentile(duration_ms, 95) by service",
  },
  dcount: {
    desc: "Calculates the distinct count of unique values in each group.",
    syntax: "dcount(expr)",
    arityLabel: "1 argument",
    snippet: "dcount(${1:field})",
    example: "summarize dcount(user.id) by service",
  },
  first: {
    desc: "Returns the first observed value of an expression in each group.",
    syntax: "first(expr)",
    arityLabel: "1 argument",
    snippet: "first(${1:field})",
    example: "summarize first(message) by service",
  },
  last: {
    desc: "Returns the last observed value of an expression in each group.",
    syntax: "last(expr)",
    arityLabel: "1 argument",
    snippet: "last(${1:field})",
    example: "summarize last(message) by service",
  },
};

const KEYWORD_DOCS: Record<string, string> = {
  from: "Specifies the data source table (e.g. `from events`).",
  where: 'Filters rows based on a boolean condition (e.g. `where level = "error"`).',
  summarize: "Aggregates rows by group keys (e.g. `summarize count() by service`).",
  by: "Specifies the grouping columns in a `summarize` or `top` stage.",
  sort: "Orders output rows (e.g. `sort timestamp desc`).",
  limit: "Limits output to the first N rows.",
  offset: "Skips the first N rows before returning results.",
  distinct: "Deduplicates output rows by the specified columns.",
  project: "Selects and optionally renames columns to include in the output.",
  extend: "Computes and appends new derived columns to output rows.",
  top: "Returns the top N rows ordered by a column (e.g. `top 10 by duration_ms desc`).",
  timeseries: "Buckets events into time intervals (e.g. `timeseries 5m`).",
  as: "Assigns an output alias to a projected or aggregated expression.",
  asc: "Sorts values in ascending order.",
  desc: "Sorts values in descending order.",
  and: "Logical conjunction requiring both boolean operands to be true.",
  or: "Logical disjunction requiring at least one boolean operand to be true.",
  not: "Logical negation inverting a boolean predicate.",
  in: 'Checks whether a value matches any item in a list (e.g. `level in ("error", "fatal")`).',
  between: "Checks whether a value falls within an inclusive range (e.g. `status_code between 500 and 599`).",
  true: "Boolean literal representing true.",
  false: "Boolean literal representing false.",
  null: "Null literal representing an absent value.",
  nulls: "Controls null ordering in a `sort` stage (e.g. `sort duration_ms desc nulls last`).",
};

const OPERATOR_DOCS: Record<string, string> = {
  matches: 'Regular expression match operator (e.g. `path matches "^/api/v[0-9]+"`).',
  contains: 'Substring containment operator (e.g. `message contains "timeout"`).',
  has: 'Whole-token/substring membership operator (e.g. `message has "error"`).',
  startswith: 'Prefix match operator (e.g. `path startswith "/api"`).',
  endswith: 'Suffix match operator (e.g. `path endswith ".json"`).',
};

const SNIPPETS = [
  {
    label: "summarize count by bin",
    insertText: "summarize event_count = count() by bin(timestamp, ${1:5m})",
    detail: "LQL Aggregate Snippet",
    documentation: "Group events into time buckets and count totals",
  },
  {
    label: "summarize latency percentiles",
    insertText:
      "summarize p50_duration_ms = p50(${1:duration_ms}), p95_duration_ms = p95(${1:duration_ms}), p99_duration_ms = p99(${1:duration_ms}) by ${2:service}",
    detail: "LQL Latency Percentiles",
    documentation: "Compute P50, P95, and P99 latency percentiles by service",
  },
  {
    label: "filter errors and sort",
    insertText: 'where level = "error" or level = "fatal"\n| sort timestamp desc\n| take ${1:100}',
    detail: "LQL Filter Snippet",
    documentation: "Filter for critical errors and sort by latest",
  },
  {
    label: "top routes by latency",
    insertText:
      'where route != ""\n| summarize event_count = count(), avg_duration_ms = avg(duration_ms), p95_duration_ms = p95(duration_ms) by route\n| sort p95_duration_ms desc\n| take 20',
    detail: "LQL Slow Endpoints Snippet",
    documentation: "Find the slowest API endpoints by P95 duration",
  },
];

const FUNCTION_MAP = new Map<string, LqlFunctionManifest>(
  LQL_MANIFEST.functions.map((fn) => [fn.name, fn])
);

const ALIAS_MAP = new Map<string, LqlAliasEntry>(
  LQL_MANIFEST.aliases.map((entry) => [entry.alias, entry])
);

const CANONICAL_FIELD_MAP = new Map<string, LqlCanonicalFieldManifest>(
  LQL_MANIFEST.canonical_fields.map((field) => [field.name, field])
);

export function formatArityLabel(arity: LqlArity): string {
  switch (arity.kind) {
    case "exact":
      return arity.count === 1 ? "1 argument" : `${arity.count} arguments`;
    case "range":
      return `${arity.min}..${arity.max} arguments`;
    case "at_least":
      return `${arity.min}+ arguments`;
  }
}

export function formatReturnTypeLabel(returns: LqlReturnType): string {
  switch (returns.kind) {
    case "fixed":
      return returns.value_type;
    case "arg":
      return `arg${returns.index} type`;
  }
}

function parameterNamesForFunction(fn: LqlFunctionManifest): string[] {
  const custom = SCALAR_FUNCTION_DOCS[fn.name]?.params;
  switch (fn.arity.kind) {
    case "exact": {
      const names: string[] = [];
      for (let i = 0; i < fn.arity.count; i++) {
        names.push(custom?.[i] ?? `arg${i + 1}`);
      }
      return names;
    }
    case "range": {
      const names: string[] = [];
      for (let i = 0; i < fn.arity.max; i++) {
        names.push(custom?.[i] ?? `arg${i + 1}`);
      }
      return names;
    }
    case "at_least": {
      const count = Math.max(fn.arity.min, custom?.length ?? fn.arity.min);
      const names: string[] = [];
      for (let i = 0; i < count; i++) {
        names.push(custom?.[i] ?? `arg${i + 1}`);
      }
      return names;
    }
  }
}

export function formatFunctionSignature(fn: LqlFunctionManifest): string {
  const params = parameterNamesForFunction(fn);
  let argList: string;
  switch (fn.arity.kind) {
    case "exact":
      argList = params.join(", ");
      break;
    case "range": {
      const required = params.slice(0, fn.arity.min);
      const optional = params.slice(fn.arity.min).map((name) => `[${name}]`);
      argList = [...required, ...optional].join(", ");
      break;
    }
    case "at_least":
      argList = `${params.join(", ")}, ...`;
      break;
  }
  return `${fn.name}(${argList}) -> ${formatReturnTypeLabel(fn.returns)}`;
}

export function buildFunctionSnippet(fn: LqlFunctionManifest): string {
  const params = parameterNamesForFunction(fn);
  const placeholders = SCALAR_FUNCTION_DOCS[fn.name]?.snippetPlaceholders;
  const placeholderAt = (index: number, fallback: string) => placeholders?.[index] ?? fallback;
  switch (fn.arity.kind) {
    case "exact":
      if (fn.arity.count === 0) return `${fn.name}()`;
      return `${fn.name}(${params.map((p, i) => `\${${i + 1}:${placeholderAt(i, p)}}`).join(", ")})`;
    case "range": {
      const required = params.slice(0, fn.arity.min);
      return `${fn.name}(${required.map((p, i) => `\${${i + 1}:${placeholderAt(i, p)}}`).join(", ")})`;
    }
    case "at_least":
      return `${fn.name}(${params.map((p, i) => `\${${i + 1}:${placeholderAt(i, p)}}`).join(", ")})`;
  }
}

const TOKEN_CHAR_RE = /[a-zA-Z0-9_.$]/;
const VALID_TOKEN_RE = /^\$?[a-zA-Z_][a-zA-Z0-9_.]*$/;

export function getLqlWordAtPosition(
  model: MonacoType.editor.ITextModel,
  position: MonacoType.Position
): { word: string; startColumn: number; endColumn: number } | null {
  if (typeof model.getLineContent === "function") {
    const line = model.getLineContent(position.lineNumber);
    if (line.length > 0) {
      let idx = position.column - 1;
      if (idx >= line.length) idx = line.length - 1;
      if (idx > 0 && !TOKEN_CHAR_RE.test(line[idx]) && TOKEN_CHAR_RE.test(line[idx - 1])) {
        idx -= 1;
      }
      if (idx >= 0 && idx < line.length && TOKEN_CHAR_RE.test(line[idx])) {
        let start = idx;
        while (start > 0 && TOKEN_CHAR_RE.test(line[start - 1])) {
          start -= 1;
        }
        let end = idx + 1;
        while (end < line.length && TOKEN_CHAR_RE.test(line[end])) {
          end += 1;
        }
        const candidate = line.slice(start, end);
        if (VALID_TOKEN_RE.test(candidate)) {
          return {
            word: candidate,
            startColumn: start + 1,
            endColumn: end + 1,
          };
        }
      }
    }
  }

  return model.getWordAtPosition(position);
}

function buildHoverContentsForToken(
  token: string,
  aliasNote?: string
): MonacoType.IMarkdownString[] | null {
  const aliasPrefix = aliasNote ? [{ value: aliasNote }] : [];

  const fn = FUNCTION_MAP.get(token);
  if (fn) {
    const doc = SCALAR_FUNCTION_DOCS[token];
    const signature = formatFunctionSignature(fn);
    const contents: MonacoType.IMarkdownString[] = [
      ...aliasPrefix,
      { value: `**Function: \`${signature}\`**` },
      { value: `Arity: \`${formatArityLabel(fn.arity)}\` | Returns: \`${formatReturnTypeLabel(fn.returns)}\`` },
    ];
    if (doc) {
      contents.push({ value: doc.desc });
      contents.push({ value: `*Example:* \`${doc.example}\`` });
    }
    return contents;
  }

  const agg = AGGREGATE_DOCS[token];
  if (agg) {
    return [
      ...aliasPrefix,
      { value: `**Aggregate: \`${agg.syntax}\`**` },
      { value: `Arity: \`${agg.arityLabel}\`` },
      { value: agg.desc },
      { value: `*Example:* \`${agg.example}\`` },
    ];
  }

  const opDoc = OPERATOR_DOCS[token];
  if (opDoc) {
    return [
      ...aliasPrefix,
      { value: `**LQL Operator: \`${token}\`**` },
      { value: opDoc },
    ];
  }

  const kwDoc = KEYWORD_DOCS[token];
  if (kwDoc) {
    return [
      ...aliasPrefix,
      { value: `**LQL Keyword: \`${token}\`**` },
      { value: kwDoc },
    ];
  }

  const field = CANONICAL_FIELD_MAP.get(token);
  if (field) {
    return [
      { value: `**Canonical Field: \`${field.name}\`**` },
      {
        value: `Type: \`${field.field_type}\` | Nullable: \`${field.nullable}\` | Structured: \`${field.structured}\` | Storage: \`${field.physical.storage}\``,
      },
    ];
  }

  if (getKnownFields().includes(token)) {
    return [
      { value: `**Canonical Field: \`${token}\`**` },
      { value: "Known Loza canonical field" },
    ];
  }

  return null;
}

export function registerLqlCompletionProvider(
  monaco: typeof MonacoType,
  getCustomAttributes?: () => string[]
): void {
  if (getCustomAttributes) {
    fallbackCustomAttributesAccessor = getCustomAttributes;
  }

  if (isCompletionProviderRegistered && isHoverProviderRegistered) return;

  if (!isCompletionProviderRegistered) {
    monaco.languages.registerCompletionItemProvider(LQL_LANGUAGE_ID, {
      triggerCharacters: [".", "|"],
      provideCompletionItems: (model, position) => {
        const textBeforeCursor =
          typeof model.getValueInRange === "function"
            ? model.getValueInRange({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: position.lineNumber,
                endColumn: position.column,
              })
            : typeof model.getLineContent === "function"
            ? model.getLineContent(position.lineNumber).slice(0, position.column - 1)
            : "";

        const context = analyzeLqlCompletionContext(textBeforeCursor);
        if (context.kind === "none" || context.kind === "take_limit") {
          return { suggestions: [] };
        }

        const word = model.getWordUntilPosition(position);
        const linePrefix =
          typeof model.getLineContent === "function"
            ? model.getLineContent(position.lineNumber).slice(0, position.column - 1)
            : textBeforeCursor.split("\n").pop() ?? "";
        const dottedMatch = linePrefix.match(/([a-zA-Z_][a-zA-Z0-9_.]*)$/);
        const startColumn = dottedMatch
          ? Math.min(word.startColumn, position.column - dottedMatch[1].length)
          : word.startColumn;

        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn,
          endColumn: position.column,
        };
        const suggestions: MonacoType.languages.CompletionItem[] = [];

        const pushCanonicalFields = () => {
          const seenFields = new Set<string>();
          for (const field of LQL_MANIFEST.canonical_fields) {
            seenFields.add(field.name);
            suggestions.push({
              label: field.name,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: field.name,
              detail: `${field.field_type} (${field.physical.storage})`,
              documentation: `Type: \`${field.field_type}\` | Nullable: \`${field.nullable}\` | Structured: \`${field.structured}\` | Storage: \`${field.physical.storage}\``,
              range,
            });
          }
          for (const fieldName of getKnownFields()) {
            if (seenFields.has(fieldName)) continue;
            seenFields.add(fieldName);
            suggestions.push({
              label: fieldName,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: fieldName,
              detail: "Loza Canonical Field",
              range,
            });
          }
        };

        const pushCustomAttributes = () => {
          const scopedAttrs = getModelCustomAttributes(model);
          const modelUri = typeof model.uri?.toString === "function" ? model.uri.toString() : "";
          const uriGetter = modelUri ? modelCustomAttributesGetters.get(modelUri) : undefined;
          const customAttrs =
            scopedAttrs !== null
              ? scopedAttrs
              : uriGetter
                ? uriGetter()
                : fallbackCustomAttributesAccessor
                  ? fallbackCustomAttributesAccessor()
                  : [];
          const seen = new Set<string>();
          for (const attr of customAttrs) {
            const label = attr.startsWith("attrs.") ? attr : `attrs.${attr}`;
            if (!isLqlIdentifier(label) || seen.has(label)) continue;
            seen.add(label);
            suggestions.push({
              label,
              kind: monaco.languages.CompletionItemKind.Property,
              insertText: label,
              detail: "Dynamic Event Attribute",
              range,
            });
          }
        };

        const pushFunction = (fn: LqlFunctionManifest) => {
          const doc = SCALAR_FUNCTION_DOCS[fn.name];
          const signature = formatFunctionSignature(fn);
          suggestions.push({
            label: fn.name,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: buildFunctionSnippet(fn),
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: signature,
            documentation: doc
              ? `${doc.desc}\n\nArity: ${formatArityLabel(fn.arity)}\n\nExample: \`${doc.example}\``
              : `Arity: ${formatArityLabel(fn.arity)}`,
            range,
          });
        };

        const pushKeyword = (kw: string, detail?: string, docKey = kw) => {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            detail,
            documentation: KEYWORD_DOCS[docKey],
            range,
          });
        };

        const pushOperators = () => {
          for (const kw of WHERE_EXTRA_OPERATORS) {
            suggestions.push({
              label: kw,
              kind: monaco.languages.CompletionItemKind.Operator,
              insertText: kw,
              documentation: KEYWORD_DOCS[kw],
              range,
            });
          }
          for (const op of ALL_COMPARISON_OPERATORS) {
            if (op === "=~" || op === "!~") continue;
            suggestions.push({
              label: op,
              kind: monaco.languages.CompletionItemKind.Operator,
              insertText: op,
              detail: `LQL comparison operator: field ${op} value`,
              range,
            });
          }
          for (const operator of [...LQL_MANIFEST.operators.infix, ...LQL_SYMBOL_OPERATORS]) {
            suggestions.push({
              label: operator,
              kind: monaco.languages.CompletionItemKind.Operator,
              insertText: operator,
              detail: `LQL infix operator: field ${operator} value`,
              documentation: OPERATOR_DOCS[operator],
              range,
            });
          }
          for (const aliasEntry of LQL_MANIFEST.aliases) {
            if (aliasEntry.category === "operator") {
              suggestions.push({
                label: aliasEntry.alias,
                kind: monaco.languages.CompletionItemKind.Operator,
                insertText: aliasEntry.alias,
                detail: `Alias for ${aliasEntry.canonical}`,
                documentation: OPERATOR_DOCS[aliasEntry.canonical],
                range,
              });
            }
          }
        };

        switch (context.kind) {
          case "query_start": {
            pushKeyword("from");
            suggestions.push({
              label: "from events",
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: "from events\n| ${1:where }",
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: "LQL Query Start",
              documentation: "Start a pipeline querying canonical wide events",
              range,
            });
            break;
          }

          case "from_source": {
            for (const source of LQL_DATA_SOURCES) {
              suggestions.push({
                label: source,
                kind: monaco.languages.CompletionItemKind.Class,
                insertText: source,
                detail: "Loza Data Source",
                range,
              });
            }
            break;
          }

          case "stage_keyword": {
            const seenKeywords = new Set<string>();
            for (const kw of LQL_STAGE_KEYWORDS) {
              seenKeywords.add(kw);
              pushKeyword(kw);
            }
            for (const aliasEntry of LQL_MANIFEST.aliases) {
              if (
                aliasEntry.category === "keyword" &&
                (LQL_STAGE_KEYWORDS as readonly string[]).includes(aliasEntry.canonical) &&
                !seenKeywords.has(aliasEntry.alias)
              ) {
                seenKeywords.add(aliasEntry.alias);
                pushKeyword(
                  aliasEntry.alias,
                  `Alias for ${aliasEntry.canonical}`,
                  aliasEntry.canonical
                );
              }
            }
            for (const snippet of SNIPPETS) {
              suggestions.push({
                label: snippet.label,
                kind: monaco.languages.CompletionItemKind.Snippet,
                insertText: snippet.insertText,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                detail: snippet.detail,
                documentation: snippet.documentation,
                range,
              });
            }
            break;
          }

          case "attrs_prefix": {
            pushCustomAttributes();
            break;
          }

          case "where": {
            const fineContext = detectLqlCompletionContext(textBeforeCursor);
            if (fineContext === "operator") {
              pushOperators();
              break;
            }
            if (fineContext === "logical") {
              for (const kw of ["and", "or"]) {
                pushKeyword(kw);
              }
              break;
            }
            pushCanonicalFields();
            pushCustomAttributes();
            if (fineContext === "value") {
              for (const kw of VALUE_KEYWORDS) {
                pushKeyword(kw);
              }
            } else {
              pushKeyword("not");
            }
            for (const fn of LQL_MANIFEST.functions) {
              pushFunction(fn);
            }
            break;
          }

          case "extend_or_project": {
            pushCanonicalFields();
            pushCustomAttributes();
            pushKeyword("as");
            for (const fn of LQL_MANIFEST.functions) {
              pushFunction(fn);
            }
            break;
          }

          case "summarize_agg": {
            for (const agg of LQL_MANIFEST.aggregates) {
              const doc = AGGREGATE_DOCS[agg];
              suggestions.push({
                label: agg,
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: doc?.snippet ?? `${agg}(\${1:field})`,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                detail: doc ? `Aggregate: ${doc.syntax}` : `Aggregate: ${agg}()`,
                documentation: doc ? `${doc.desc}\n\nExample: \`${doc.example}\`` : undefined,
                range,
              });
            }
            for (const aliasEntry of LQL_MANIFEST.aliases) {
              if (aliasEntry.category === "aggregate") {
                const aggDoc = AGGREGATE_DOCS[aliasEntry.canonical];
                const snippet = aggDoc
                  ? aggDoc.snippet.replace(aliasEntry.canonical, aliasEntry.alias)
                  : `${aliasEntry.alias}(\${1:field})`;
                suggestions.push({
                  label: aliasEntry.alias,
                  kind: monaco.languages.CompletionItemKind.Function,
                  insertText: snippet,
                  insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                  detail: `Alias for ${aliasEntry.canonical}()`,
                  documentation: aggDoc?.desc,
                  range,
                });
              }
            }
            if (context.hasSummarizeExpr) {
              pushKeyword("by");
            }
            break;
          }

          case "summarize_agg_arg": {
            pushCanonicalFields();
            pushCustomAttributes();
            break;
          }

          case "summarize_by": {
            pushCanonicalFields();
            pushCustomAttributes();
            const binFn = FUNCTION_MAP.get("bin");
            if (binFn) {
              pushFunction(binFn);
            }
            break;
          }

          case "sort": {
            const fineSortContext = detectLqlCompletionContext(textBeforeCursor);
            if (fineSortContext !== "sort_direction") {
              pushCanonicalFields();
              pushCustomAttributes();
            }
            for (const kw of SORT_DIR_KEYWORDS) {
              pushKeyword(kw);
            }
            break;
          }

          case "distinct": {
            pushCanonicalFields();
            pushCustomAttributes();
            break;
          }
        }
        return { suggestions };
      },
    });
    isCompletionProviderRegistered = true;
  }

  if (!isHoverProviderRegistered) {
    monaco.languages.registerHoverProvider(LQL_LANGUAGE_ID, {
      provideHover: (model, position) => {
        const word = getLqlWordAtPosition(model, position);
        if (!word) return null;

        const token = word.word.toLowerCase();
        const range = new monaco.Range(
          position.lineNumber,
          word.startColumn,
          position.lineNumber,
          word.endColumn
        );

        const aliasEntry = ALIAS_MAP.get(token);
        if (aliasEntry) {
          const contents = buildHoverContentsForToken(
            aliasEntry.canonical,
            `**Alias: \`${aliasEntry.alias}\` -> \`${aliasEntry.canonical}\`**`
          );
          if (contents) {
            return { range, contents };
          }
        }

        const contents = buildHoverContentsForToken(token);
        if (contents) {
          return { range, contents };
        }

        return null;
      },
    });
    isHoverProviderRegistered = true;
  }
}
