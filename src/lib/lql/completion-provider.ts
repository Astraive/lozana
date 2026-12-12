import type * as MonacoType from "monaco-editor";
import {
  LQL_LANGUAGE_ID,
  LQL_KEYWORDS,
  LQL_AGGREGATES,
  LQL_OPERATORS,
} from "./monaco-lql";
import {
  LQL_CATALOG,
  getKnownFields,
  type LqlFunctionCatalogEntry,
} from "./wasm-client";

let isCompletionProviderRegistered = false;
let isHoverProviderRegistered = false;

const LQL_SYMBOL_OPERATORS = LQL_CATALOG.comparison_operators.filter(
  (op) => op === "=~" || op === "!~"
);

function formatFunctionSyntax(fn: LqlFunctionCatalogEntry): string {
  switch (fn.arity.kind) {
    case "exact":
      if (fn.arity.count === 0) return `${fn.name}()`;
      if (fn.arity.count === 1) return `${fn.name}(arg)`;
      return `${fn.name}(${Array.from({ length: fn.arity.count }, (_, i) => `arg${i + 1}`).join(", ")})`;
    case "range": {
      const { min, max } = fn.arity;
      const required = Array.from({ length: min }, (_, i) => `arg${i + 1}`);
      const optional = Array.from(
        { length: Math.max(0, max - min) },
        (_, i) => `[arg${min + i + 1}]`
      );
      return `${fn.name}(${[...required, ...optional].join(", ")})`;
    }
    case "at_least": {
      const base = Array.from({ length: fn.arity.min }, (_, i) => `arg${i + 1}`);
      return `${fn.name}(${base.join(", ")}, ...)`;
    }
  }
}

function formatFunctionSnippet(fn: LqlFunctionCatalogEntry): string {
  switch (fn.arity.kind) {
    case "exact":
      if (fn.arity.count === 0) return `${fn.name}()`;
      if (fn.arity.count === 1) return `${fn.name}(\${1:arg})`;
      return `${fn.name}(${Array.from(
        { length: fn.arity.count },
        (_, i) => `\${${i + 1}:arg${i + 1}}`
      ).join(", ")})`;
    case "range":
      return `${fn.name}(${Array.from(
        { length: fn.arity.min },
        (_, i) => `\${${i + 1}:arg${i + 1}}`
      ).join(", ")})`;
    case "at_least":
      return `${fn.name}(\${1:arg1}, \${2:arg2})`;
  }
}

function formatReturnType(fn: LqlFunctionCatalogEntry): string {
  return fn.returns.kind === "fixed"
    ? fn.returns.value_type
    : `same as arg${fn.returns.index + 1}`;
}

const FUNCTION_BY_NAME = new Map<string, LqlFunctionCatalogEntry>(
  LQL_CATALOG.functions.map((fn) => [fn.name.toLowerCase(), fn])
);

const AGGREGATE_DOCS: Record<string, { syntax: string; desc: string }> = {
  count: { syntax: "count()", desc: "Returns the count of events in each group." },
  sum: { syntax: "sum(numeric_field)", desc: "Calculates the sum of numeric values." },
  avg: { syntax: "avg(numeric_field)", desc: "Calculates the arithmetic average of numeric values." },
  min: { syntax: "min(field)", desc: "Returns the minimum value in each group." },
  max: { syntax: "max(field)", desc: "Returns the maximum value in each group." },
  p50: { syntax: "p50(numeric_field)", desc: "Calculates the 50th percentile (median) of a numeric expression." },
  p95: { syntax: "p95(numeric_field)", desc: "Calculates the 95th percentile of a numeric expression." },
  p99: { syntax: "p99(numeric_field)", desc: "Calculates the 99th percentile of a numeric expression." },
  percentile: { syntax: "percentile(numeric_field, p)", desc: "Calculates the specified percentile of a numeric expression." },
  dcount: { syntax: "dcount(field)", desc: "Calculates the approximate distinct count of unique values." },
  first: { syntax: "first(field)", desc: "Returns the first value in each group." },
  last: { syntax: "last(field)", desc: "Returns the last value in each group." },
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
  timeseries: "Buckets events into time intervals for time-series analysis.",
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
    insertText: 'where route != ""\n| summarize event_count = count(), avg_duration_ms = avg(duration_ms), p95_duration_ms = p95(duration_ms) by route\n| sort p95_duration_ms desc\n| take 20',
    detail: "LQL Slow Endpoints Snippet",
    documentation: "Find the slowest API endpoints by P95 duration",
  },
];

export function registerLqlCompletionProvider(
  monaco: typeof MonacoType,
  getCustomAttributes?: () => string[]
): void {
  if (isCompletionProviderRegistered && isHoverProviderRegistered) return;

  if (!isCompletionProviderRegistered) {
    monaco.languages.registerCompletionItemProvider(LQL_LANGUAGE_ID, {
      provideCompletionItems: (model, position) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        const suggestions: MonacoType.languages.CompletionItem[] = [];

        // 1. Snippets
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

        // 2. Keywords
        for (const kw of LQL_KEYWORDS) {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            documentation: KEYWORD_DOCS[kw],
            range,
          });
        }

        // 3. Infix operators
        for (const operator of [...LQL_OPERATORS, ...LQL_SYMBOL_OPERATORS]) {
          suggestions.push({
            label: operator,
            kind: monaco.languages.CompletionItemKind.Operator,
            insertText: operator,
            detail: `LQL infix operator: field ${operator} value`,
            range,
          });
        }

        // 4. Aggregates
        for (const agg of LQL_AGGREGATES) {
          const aggDoc = AGGREGATE_DOCS[agg];
          suggestions.push({
            label: agg,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: agg === "count"
              ? "count()"
              : agg === "percentile"
              ? "percentile(${1:field}, ${2:95})"
              : `${agg}(\${1:field})`,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: aggDoc?.syntax ?? `Aggregate function: ${agg}()`,
            documentation: aggDoc?.desc,
            range,
          });
        }

        // 5. Built-in scalar functions from generated LQL catalog
        for (const fn of LQL_CATALOG.functions) {
          const syntax = formatFunctionSyntax(fn);
          const returnType = formatReturnType(fn);
          suggestions.push({
            label: fn.name,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: formatFunctionSnippet(fn),
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: `${syntax} -> ${returnType}`,
            documentation: fn.description,
            range,
          });
        }

        // 6. Canonical fields from WASM known_fields() (with catalog fallback)
        for (const field of getKnownFields()) {
          suggestions.push({
            label: field,
            kind: monaco.languages.CompletionItemKind.Field,
            insertText: field,
            detail: "Loza Canonical Field",
            range,
          });
        }

        // 7. Dynamic schema custom attributes
        if (getCustomAttributes) {
          const customAttrs = getCustomAttributes();
          for (const attr of customAttrs) {
            suggestions.push({
              label: attr.startsWith("attrs.") ? attr : `attrs.${attr}`,
              kind: monaco.languages.CompletionItemKind.Property,
              insertText: attr.startsWith("attrs.") ? attr : `attrs.${attr}`,
              detail: "Dynamic Event Attribute",
              range,
            });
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
        const word = model.getWordAtPosition(position);
        if (!word) return null;

        const token = word.word.toLowerCase();
        const hoverRange = new monaco.Range(
          position.lineNumber,
          word.startColumn,
          position.lineNumber,
          word.endColumn
        );

        const fn = FUNCTION_BY_NAME.get(token);
        if (fn) {
          const syntax = formatFunctionSyntax(fn);
          const returnType = formatReturnType(fn);
          return {
            range: hoverRange,
            contents: [
              { value: `**Function: \`${syntax}\`** (\`${returnType}\`)` },
              { value: fn.description },
            ],
          };
        }

        const agg = AGGREGATE_DOCS[token];
        if (agg) {
          return {
            range: hoverRange,
            contents: [
              { value: `**Aggregate: \`${agg.syntax}\`**` },
              { value: agg.desc },
            ],
          };
        }

        if (KEYWORD_DOCS[token]) {
          return {
            range: hoverRange,
            contents: [
              { value: `**LQL Keyword: \`${token}\`**` },
              { value: KEYWORD_DOCS[token] },
            ],
          };
        }

        if (getKnownFields().includes(token)) {
          return {
            range: hoverRange,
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
