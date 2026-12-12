import type * as MonacoType from "monaco-editor";
import {
  LQL_LANGUAGE_ID,
  LQL_AGGREGATES,
  LQL_FUNCTIONS,
  LQL_OPERATORS,
  LQL_CANONICAL_FIELDS,
} from "./monaco-lql";
import {
  analyzeLqlCompletionContext,
  LQL_CONDITION_KEYWORDS,
  LQL_DATA_SOURCES,
  LQL_STAGE_KEYWORDS,
} from "./completion-context";

let isCompletionProviderRegistered = false;
let isHoverProviderRegistered = false;
let customAttributesAccessor: () => string[] = () => [];

export function setLqlCustomAttributesAccessor(accessor: () => string[]): void {
  customAttributesAccessor = accessor;
}

const LQL_SYMBOL_OPERATORS = ["=~", "!~"];

const FUNCTION_DOCS: Record<string, { desc: string; syntax: string; example: string; snippet?: string }> = {
  bin: {
    desc: "Rounds values down to an integer multiple of the given bin size. Commonly used for time-series aggregation.",
    syntax: "bin(timestamp, duration)",
    example: "summarize count() by bin(timestamp, 5m)",
    snippet: "bin(${1:timestamp}, ${2:5m})",
  },
  ago: {
    desc: "Subtracts the given duration from the current time.",
    syntax: "ago(duration)",
    example: "where timestamp >= ago(1h)",
    snippet: "ago(${1:1h})",
  },
  now: {
    desc: "Returns the current UTC timestamp.",
    syntax: "now()",
    example: "where timestamp <= now()",
    snippet: "now()",
  },
  count: {
    desc: "Returns the count of events in each group.",
    syntax: "count()",
    example: "summarize count() by service",
  },
  p95: {
    desc: "Calculates the 95th percentile of a numeric expression across events.",
    syntax: "p95(numeric_field)",
    example: "summarize p95(duration_ms) by service",
  },
  p99: {
    desc: "Calculates the 99th percentile of a numeric expression across events.",
    syntax: "p99(numeric_field)",
    example: "summarize p99(duration_ms) by route",
  },
  avg: {
    desc: "Calculates the arithmetic average of numeric values.",
    syntax: "avg(numeric_field)",
    example: "summarize avg(duration_ms) by service",
  },
  dcount: {
    desc: "Calculates the approximate distinct count of unique values.",
    syntax: "dcount(field)",
    example: "summarize dcount(user.id) by service",
  },
  coalesce: {
    desc: "Returns the first non-null argument.",
    syntax: "coalesce(expr1, expr2, ...)",
    example: 'extend user_id = coalesce(user.id, tenant.id, "anonymous")',
    snippet: "coalesce(${1:expr1}, ${2:expr2})",
  },
  if: {
    desc: "Evaluates a condition and returns the second argument when true, or the third argument otherwise.",
    syntax: "if(condition, then_expr, else_expr)",
    example: 'extend status_class = if(status_code >= 500, "5xx", "ok")',
    snippet: "if(${1:condition}, ${2:then_expr}, ${3:else_expr})",
  },
  isempty: {
    desc: "Returns true if the argument is null or an empty string.",
    syntax: "isempty(expr)",
    example: "where isempty(error.message)",
    snippet: "isempty(${1:field})",
  },
  isnotempty: {
    desc: "Returns true if the argument is neither null nor an empty string.",
    syntax: "isnotempty(expr)",
    example: "where isnotempty(error.message)",
    snippet: "isnotempty(${1:field})",
  },
  strlen: {
    desc: "Returns the character length of a string.",
    syntax: "strlen(str)",
    example: "extend msg_len = strlen(message)",
    snippet: "strlen(${1:field})",
  },
  tolower: {
    desc: "Converts a string to lowercase.",
    syntax: "tolower(str)",
    example: 'where tolower(level) = "error"',
    snippet: "tolower(${1:field})",
  },
  toupper: {
    desc: "Converts a string to uppercase.",
    syntax: "toupper(str)",
    example: "extend method_upper = toupper(http.method)",
    snippet: "toupper(${1:field})",
  },
  trim: {
    desc: "Removes leading and trailing whitespace from a string.",
    syntax: "trim(str)",
    example: "extend clean_msg = trim(message)",
    snippet: "trim(${1:field})",
  },
  substring: {
    desc: "Extracts a substring starting at the given offset with the specified length.",
    syntax: "substring(str, start, length)",
    example: "extend trace_prefix = substring(trace_id, 0, 8)",
    snippet: "substring(${1:field}, ${2:0}, ${3:10})",
  },
  replace: {
    desc: "Replaces occurrences of a target substring with a replacement string.",
    syntax: "replace(str, from, to)",
    example: 'extend normalized = replace(path, "/v1/", "/v2/")',
    snippet: 'replace(${1:field}, ${2:"old"}, ${3:"new"})',
  },
  split: {
    desc: "Splits a string into an array of substrings using the given delimiter.",
    syntax: "split(str, delimiter)",
    example: 'extend segments = split(path, "/")',
    snippet: 'split(${1:field}, ${2:","})',
  },
  array_length: {
    desc: "Returns the number of elements in an array.",
    syntax: "array_length(array)",
    example: "extend error_count = array_length(errors)",
    snippet: "array_length(${1:field})",
  },
  typeof: {
    desc: "Returns the runtime type name of an expression.",
    syntax: "typeof(expr)",
    example: "extend payload_type = typeof(attrs.payload)",
    snippet: "typeof(${1:field})",
  },
  to_string: {
    desc: "Converts an expression to a string.",
    syntax: "to_string(expr)",
    example: "extend status_text = to_string(status_code)",
    snippet: "to_string(${1:field})",
  },
  to_int: {
    desc: "Converts an expression to a 64-bit integer.",
    syntax: "to_int(expr)",
    example: "extend retries = to_int(attrs.retries)",
    snippet: "to_int(${1:field})",
  },
  to_float: {
    desc: "Converts an expression to a floating-point number.",
    syntax: "to_float(expr)",
    example: "extend latency_sec = to_float(duration_ms) / 1000",
    snippet: "to_float(${1:field})",
  },
  abs: {
    desc: "Returns the absolute value of a numeric expression.",
    syntax: "abs(num)",
    example: "extend abs_delta = abs(duration_ms - 100)",
    snippet: "abs(${1:field})",
  },
  round: {
    desc: "Rounds a numeric expression to the nearest integer or specified decimal places.",
    syntax: "round(num[, precision])",
    example: "extend rounded_ms = round(duration_ms, 2)",
    snippet: "round(${1:field})",
  },
  floor: {
    desc: "Rounds a numeric expression down to the nearest integer.",
    syntax: "floor(num)",
    example: "extend floor_ms = floor(duration_ms)",
    snippet: "floor(${1:field})",
  },
  ceil: {
    desc: "Rounds a numeric expression up to the nearest integer.",
    syntax: "ceil(num)",
    example: "extend ceil_ms = ceil(duration_ms)",
    snippet: "ceil(${1:field})",
  },
  log: {
    desc: "Returns the natural logarithm of a positive numeric expression.",
    syntax: "log(num)",
    example: "extend log_duration = log(duration_ms)",
    snippet: "log(${1:field})",
  },
  sqrt: {
    desc: "Returns the square root of a non-negative numeric expression.",
    syntax: "sqrt(num)",
    example: "extend root_duration = sqrt(duration_ms)",
    snippet: "sqrt(${1:field})",
  },
};

const KEYWORD_DOCS: Record<string, string> = {
  from: "Specifies the data source table (e.g. `from events`).",
  where: "Filters rows based on a boolean condition (e.g. `where level = 'error'`).",
  summarize: "Aggregates data by group keys (e.g. `summarize count() by service`).",
  by: "Specifies the grouping columns in a summarize clause.",
  sort: "Orders output rows (e.g. `sort timestamp desc`).",
  take: "Limits output to the top N rows (alias: `limit`).",
  limit: "Limits output to the top N rows.",
  distinct: "Deduplicates output rows by specified columns.",
  project: "Selects and renames columns to include in the output.",
  extend: "Computes and adds new derived columns to output rows.",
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
    insertText: "summarize p50_duration_ms = p50(${1:duration_ms}), p95_duration_ms = p95(${1:duration_ms}), p99_duration_ms = p99(${1:duration_ms}) by ${2:service}",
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
    insertText: "where route != \"\"\n| summarize event_count = count(), avg_duration_ms = avg(duration_ms), p95_duration_ms = p95(duration_ms) by route\n| sort p95_duration_ms desc\n| take 20",
    detail: "LQL Slow Endpoints Snippet",
    documentation: "Find the slowest API endpoints by P95 duration",
  },
];

export function registerLqlCompletionProvider(
  monaco: typeof MonacoType,
  getCustomAttributes?: () => string[]
): void {
  if (getCustomAttributes) {
    customAttributesAccessor = getCustomAttributes;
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
          for (const field of LQL_CANONICAL_FIELDS) {
            suggestions.push({
              label: field,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: field,
              detail: "Loza Canonical Field",
              range,
            });
          }
        };

        const pushCustomAttributes = () => {
          const customAttrs = customAttributesAccessor();
          const seen = new Set<string>();
          for (const attr of customAttrs) {
            const label = attr.startsWith("attrs.") ? attr : `attrs.${attr}`;
            if (seen.has(label)) continue;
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

        const pushFunction = (fn: string) => {
          const doc = FUNCTION_DOCS[fn];
          suggestions.push({
            label: fn,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: doc?.snippet ?? `${fn}(\${1:arg})`,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: doc?.syntax || `Function: ${fn}()`,
            documentation: doc ? `${doc.desc}\n\nExample: \`${doc.example}\`` : undefined,
            range,
          });
        };

        const pushKeyword = (kw: string) => {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            documentation: KEYWORD_DOCS[kw],
            range,
          });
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
            for (const kw of LQL_STAGE_KEYWORDS) {
              pushKeyword(kw);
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
            pushCanonicalFields();
            pushCustomAttributes();
            for (const operator of [...LQL_OPERATORS, ...LQL_SYMBOL_OPERATORS]) {
              suggestions.push({
                label: operator,
                kind: monaco.languages.CompletionItemKind.Operator,
                insertText: operator,
                detail: `LQL infix operator: field ${operator} value`,
                range,
              });
            }
            for (const kw of LQL_CONDITION_KEYWORDS) {
              pushKeyword(kw);
            }
            for (const fn of LQL_FUNCTIONS) {
              pushFunction(fn);
            }
            break;
          }

          case "extend_or_project": {
            pushCanonicalFields();
            pushCustomAttributes();
            pushKeyword("as");
            for (const fn of LQL_FUNCTIONS) {
              pushFunction(fn);
            }
            break;
          }

          case "summarize_agg": {
            for (const agg of LQL_AGGREGATES) {
              suggestions.push({
                label: agg,
                kind: monaco.languages.CompletionItemKind.Function,
                insertText:
                  agg === "count"
                    ? "count()"
                    : agg === "percentile"
                    ? "percentile(${1:field}, ${2:95})"
                    : `${agg}(\${1:field})`,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                detail: `Aggregate function: ${agg}()`,
                range,
              });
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
            pushFunction("bin");
            break;
          }

          case "sort": {
            pushCanonicalFields();
            pushCustomAttributes();
            pushKeyword("asc");
            pushKeyword("desc");
            pushKeyword("nulls");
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

    // Hover Provider
    monaco.languages.registerHoverProvider(LQL_LANGUAGE_ID, {
      provideHover: (model, position) => {
        const word = model.getWordAtPosition(position);
        if (!word) return null;

        const token = word.word.toLowerCase();

        if (FUNCTION_DOCS[token]) {
          const info = FUNCTION_DOCS[token];
          return {
            range: new monaco.Range(
              position.lineNumber,
              word.startColumn,
              position.lineNumber,
              word.endColumn
            ),
            contents: [
              { value: `**Function: \`${info.syntax}\`**` },
              { value: info.desc },
              { value: `*Example:* \`${info.example}\`` },
            ],
          };
        }

        if (KEYWORD_DOCS[token]) {
          return {
            range: new monaco.Range(
              position.lineNumber,
              word.startColumn,
              position.lineNumber,
              word.endColumn
            ),
            contents: [
              { value: `**LQL Keyword: \`${token}\`**` },
              { value: KEYWORD_DOCS[token] },
            ],
          };
        }

        if (LQL_CANONICAL_FIELDS.includes(token)) {
          return {
            range: new monaco.Range(
              position.lineNumber,
              word.startColumn,
              position.lineNumber,
              word.endColumn
            ),
            contents: [
              { value: `**Canonical Field: \`${token}\`**` },
              { value: "Standard indexed attribute of Loza wide events" },
            ],
          };
        }

        return null;
      },
    });
    isHoverProviderRegistered = true;
  }
}
