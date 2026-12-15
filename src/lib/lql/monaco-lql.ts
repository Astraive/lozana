import type * as MonacoType from "monaco-editor";
import { LQL_MANIFEST, type LqlAliasEntry } from "./lql-manifest.generated";
import { formatLql } from "./format-lql";

export const LQL_LANGUAGE_ID = "lql";

function aliasesForCategory(category: LqlAliasEntry["category"]): string[] {
  return LQL_MANIFEST.aliases
    .filter((entry) => Object.is(entry.category, category))
    .map((entry) => entry.alias);
}

export const LQL_KEYWORDS: string[] = [
  ...LQL_MANIFEST.keywords,
  ...aliasesForCategory("keyword"),
  ...(LQL_MANIFEST.keywords.includes("nulls") ? [] : ["nulls"]),
];

export const LQL_AGGREGATES: string[] = [
  ...LQL_MANIFEST.aggregates,
  ...aliasesForCategory("aggregate"),
];

export const LQL_OPERATORS: string[] = [
  ...LQL_MANIFEST.operators.infix,
  ...aliasesForCategory("operator"),
];

export const LQL_COMPARISON_OPERATORS: string[] = [...LQL_MANIFEST.operators.comparison];

export const LQL_FUNCTIONS: string[] = LQL_MANIFEST.functions.map((fn) => fn.name);

export const LQL_CANONICAL_FIELDS: string[] = LQL_MANIFEST.canonical_fields.map(
  (field) => field.name
);

export const LQL_DURATION_UNITS: string[] = [...LQL_MANIFEST.duration_units];

export const LQL_ALIASES: readonly LqlAliasEntry[] = LQL_MANIFEST.aliases;

function buildDurationLiteralRegex(): RegExp {
  const sortedUnits = [...LQL_DURATION_UNITS].sort((a, b) => b.length - a.length);
  return new RegExp(`\\b\\d+(?:${sortedUnits.join("|")})\\b`);
}

function buildLineCommentRegex(): RegExp {
  const escaped = LQL_MANIFEST.comments.line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}.*$`);
}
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
        { include: "@whitespace" },

        [/\|\||&&/, "operator.logical"],
        [/\|/, "delimiter.pipe"],

        [new RegExp(LQL_MANIFEST.parameters.pattern), "variable.parameter"],

        [/\b\d+\.\d+\b/, "number.float"],

        [buildDurationLiteralRegex(), "number.duration"],

        [/\b\d+\b/, "number"],

        [/"([^"\\]|\\.)*"/, "string"],
        [/'([^'\\]|\\.)*'/, "string"],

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

        [/[{}()[\]]/, "@brackets"],
        [/[;,]/, "delimiter"],
        [/={2}/, "invalid"],
        [/=~|!~|!=|<=|>=|<|>|=/, "operator.comparison"],
        [/[+\-*/%]/, "operator.arithmetic"],
      ],

      whitespace: [
        [/[ \t\r\n]+/, "white"],
        [buildLineCommentRegex(), "comment"],
      ],
    },
  };
}

export function createLqlLanguageConfiguration(): MonacoType.languages.LanguageConfiguration {
  return {
    comments: {
      lineComment: LQL_MANIFEST.comments.line,
    },
    wordPattern: /\$?[a-zA-Z_][a-zA-Z0-9_.]*/,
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
}

export const LQL_LANGUAGE_CONFIGURATION: MonacoType.languages.LanguageConfiguration =
  createLqlLanguageConfiguration();

let isRegistered = false;
let isFormatterRegistered = false;

export function registerLqlLanguage(monaco: typeof MonacoType): void {
  if (!isRegistered) {
    monaco.languages.register({ id: LQL_LANGUAGE_ID });
    monaco.languages.setMonarchTokensProvider(LQL_LANGUAGE_ID, createLqlMonarchTokensProvider());
    monaco.languages.setLanguageConfiguration(LQL_LANGUAGE_ID, createLqlLanguageConfiguration());

    monaco.editor.defineTheme("lozana-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "keyword", foreground: "C586C0", fontStyle: "bold" },
        { token: "keyword.aggregate", foreground: "4EC9B0", fontStyle: "bold" },
        { token: "support.function", foreground: "DCDCAA" },
        { token: "variable.name", foreground: "9CDCFE" },
        { token: "variable.parameter", foreground: "F59E0B" },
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

    monaco.editor.defineTheme("lozana-light", {
      base: "vs",
      inherit: true,
      rules: [
        { token: "keyword", foreground: "AF00DB", fontStyle: "bold" },
        { token: "keyword.aggregate", foreground: "0070C1", fontStyle: "bold" },
        { token: "support.function", foreground: "795E26" },
        { token: "variable.name", foreground: "001080" },
        { token: "variable.parameter", foreground: "B45309" },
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
