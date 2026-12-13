import type * as MonacoType from "monaco-editor";
import { LQL_CATALOG } from "./wasm-client";
import { formatLql } from "./format-lql";

export const LQL_LANGUAGE_ID = "lql";

// Include "nulls" (sort ... nulls first/last) until the vendored LQL catalog includes it.
export const LQL_KEYWORDS: readonly string[] = LQL_CATALOG.keywords.includes("nulls")
  ? LQL_CATALOG.keywords
  : [...LQL_CATALOG.keywords, "nulls"];
export const LQL_AGGREGATES: readonly string[] = LQL_CATALOG.aggregates;
export const LQL_OPERATORS: readonly string[] = LQL_CATALOG.operators;
export const LQL_COMPARISON_OPERATORS: readonly string[] = LQL_CATALOG.comparison_operators;
export const LQL_DURATION_UNITS: readonly string[] = LQL_CATALOG.duration_units;
export const LQL_FUNCTIONS: readonly string[] = LQL_CATALOG.functions.map((fn) => fn.name);
export const LQL_CANONICAL_FIELDS: readonly string[] = LQL_CATALOG.fields;

const DURATION_UNITS_PATTERN = LQL_DURATION_UNITS.join("|");
const INTEGER_DURATION_REGEX = new RegExp(`\\b\\d+(?:${DURATION_UNITS_PATTERN})\\b`);

export function createLqlMonarchTokensProvider(): MonacoType.languages.IMonarchLanguage {
  return {
    defaultToken: "",
    tokenPostfix: ".lql",
    ignoreCase: true,

    keywords: [...LQL_KEYWORDS],
    aggregates: [...LQL_AGGREGATES],
    builtinFunctions: [...LQL_FUNCTIONS],
    operators: [...LQL_OPERATORS],
    canonicalFields: [...LQL_CANONICAL_FIELDS],

    brackets: [
      { open: "(", close: ")", token: "delimiter.parenthesis" },
      { open: "[", close: "]", token: "delimiter.bracket" },
      { open: "{", close: "}", token: "delimiter.curly" },
    ],

    tokenizer: {
      root: [
        // Whitespace and # line comments
        { include: "@whitespace" },

        // Pipe operator (distinguish from logical ||)
        [/\|\|/, "operator.logical"],
        [/&&/, "operator.logical"],
        [/\|/, "delimiter.pipe"],

        // Named parameters e.g. $service
        [/\$[a-zA-Z_][a-zA-Z0-9_]*/, "variable.parameter"],

        // Floating-point numbers (matched before integer durations so 1.5h is never a duration)
        [/\b\d+\.\d+\b/, "number.float"],

        // Integer-only durations e.g. 5m, 1h, 30s, 500ms, 7d, 2w
        [INTEGER_DURATION_REGEX, "number.duration"],

        // Integers
        [/\b\d+\b/, "number"],

        // Strings
        [/"([^"\\]|\\.)*"/, "string"],
        [/'([^'\\]|\\.)*'/, "string"],

        // Identifiers and keywords
        [
          /[a-zA-Z_][a-zA-Z0-9_.]*/,
          {
            cases: {
              "@keywords": "keyword",
              "@aggregates": "keyword.aggregate",
              "@builtinFunctions": "support.function",
              "@operators": "keyword.operator",
              "@canonicalFields": "variable.name",
              "@default": "identifier",
            },
          },
        ],

        // Delimiters and operators
        [/[{}()[\]]/, "@brackets"],
        [/[;,]/, "delimiter"],
        // == is not a valid LQL comparison operator; flag as invalid rather than operator.comparison
        [/==/, "invalid"],
        [/=~|!~|!=|<=|>=|<|>|=/, "operator.comparison"],
        [/[+\-*/%]/, "operator.arithmetic"],
      ],

      whitespace: [
        [/[ \t\r\n]+/, "white"],
        [/#.*$/, "comment"],
      ],
    },
  };
}

export const LQL_LANGUAGE_CONFIGURATION: MonacoType.languages.LanguageConfiguration = {
  comments: {
    lineComment: "#",
  },
  brackets: [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ],
  autoClosingPairs: [
    { open: "(", close: ")" },
    { open: "[", close: "]" },
    { open: "{", close: "}" },
    { open: '"', close: '"', notIn: ["string"] },
    { open: "'", close: "'", notIn: ["string"] },
  ],
};

let isRegistered = false;
let isFormatterRegistered = false;

export function registerLqlLanguage(monaco: typeof MonacoType): void {
  if (!isRegistered) {
    monaco.languages.register({ id: LQL_LANGUAGE_ID });
    monaco.languages.setMonarchTokensProvider(LQL_LANGUAGE_ID, createLqlMonarchTokensProvider());
    monaco.languages.setLanguageConfiguration(LQL_LANGUAGE_ID, LQL_LANGUAGE_CONFIGURATION);

  // Register dark theme
  monaco.editor.defineTheme("lozana-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "keyword", foreground: "C586C0", fontStyle: "bold" },
      { token: "keyword.aggregate", foreground: "4EC9B0", fontStyle: "bold" },
      { token: "support.function", foreground: "DCDCAA" },
      { token: "variable.name", foreground: "9CDCFE" },
      { token: "variable.parameter", foreground: "9CDCFE", fontStyle: "italic" },
      { token: "identifier", foreground: "D4D4D4" },
      { token: "number.duration", foreground: "B5CEA8", fontStyle: "italic" },
      { token: "number", foreground: "B5CEA8" },
      { token: "string", foreground: "CE9178" },
      { token: "delimiter.pipe", foreground: "E5C07B", fontStyle: "bold" },
      { token: "operator", foreground: "569CD6" },
      { token: "comment", foreground: "6A9955", fontStyle: "italic" },
      { token: "invalid", foreground: "F44747", fontStyle: "underline" },
    ],
    colors: {
      "editor.background": "#0c0e14",
      "editor.foreground": "#e2e8f0",
      "editor.lineHighlightBackground": "#161922",
      "editorLineNumber.foreground": "#475569",
      "editorLineNumber.activeForeground": "#94a3b8",
      "editorIndentGuide.background": "#1e293b",
      "editor.selectionBackground": "#33415580",
    },
  });

  // Register light theme
  monaco.editor.defineTheme("lozana-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "keyword", foreground: "AF00DB", fontStyle: "bold" },
      { token: "keyword.aggregate", foreground: "0070C1", fontStyle: "bold" },
      { token: "support.function", foreground: "795E26" },
      { token: "variable.name", foreground: "001080" },
      { token: "variable.parameter", foreground: "001080", fontStyle: "italic" },
      { token: "identifier", foreground: "1E293B" },
      { token: "number.duration", foreground: "098658", fontStyle: "italic" },
      { token: "number", foreground: "098658" },
      { token: "string", foreground: "A31515" },
      { token: "delimiter.pipe", foreground: "D97706", fontStyle: "bold" },
      { token: "operator", foreground: "0000FF" },
      { token: "comment", foreground: "008000", fontStyle: "italic" },
      { token: "invalid", foreground: "CD3131", fontStyle: "underline" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#0f172a",
      "editor.lineHighlightBackground": "#f1f5f9",
      "editorLineNumber.foreground": "#94a3b8",
      "editorLineNumber.activeForeground": "#475569",
      "editorIndentGuide.background": "#e2e8f0",
    },
  });

    isRegistered = true;
  }

  if (
    !isFormatterRegistered &&
    typeof monaco.languages.registerDocumentFormattingEditProvider === "function"
  ) {
    monaco.languages.registerDocumentFormattingEditProvider(LQL_LANGUAGE_ID, {
      provideDocumentFormattingEdits: (model) => {
        const source = model.getValue();
        const formatted = formatLql(source);
        if (formatted === source) {
          return [];
        }
        return [
          {
            range: model.getFullModelRange(),
            text: formatted,
          },
        ];
      },
    });
    isFormatterRegistered = true;
  }
}
