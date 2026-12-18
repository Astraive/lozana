import { isLqlIdentifier } from "./query-contract";

export type LqlCompletionContextKind =
  | "none"
  | "query_start"
  | "from_source"
  | "stage_keyword"
  | "attrs_prefix"
  | "where"
  | "extend_or_project"
  | "summarize_agg"
  | "summarize_agg_arg"
  | "summarize_by"
  | "sort"
  | "distinct"
  | "take_limit";

export interface LqlCompletionContext {
  kind: LqlCompletionContextKind;
  /** Trailing dotted identifier prefix right before the cursor (e.g. `http.` or `attrs.ten`). */
  prefix: string;
  /** True when the active summarize stage already has at least one aggregate expression before cursor. */
  hasSummarizeExpr?: boolean;
}

export const LQL_STAGE_KEYWORDS = [
  "where",
  "summarize",
  "sort",
  "take",
  "limit",
  "offset",
  "distinct",
  "project",
  "extend",
  "top",
  "timeseries",
] as const;

export const LQL_CONDITION_KEYWORDS = [
  "and",
  "or",
  "not",
  "in",
  "between",
  "true",
  "false",
  "null",
] as const;

export const LQL_DATA_SOURCES = ["events"] as const;

const TRAILING_DOTTED_TOKEN = /([a-zA-Z_][a-zA-Z0-9_.]*)$/;

/**
 * Scans `textBeforeCursor` in a single O(n) pass to detect whether the cursor is
 * inside a string literal or comment, locate the active pipeline stage after the
 * last top-level `|`, and determine the exact grammar-valid completion context.
 */
export function analyzeLqlCompletionContext(textBeforeCursor: string): LqlCompletionContext {
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;
  let hasPipe = false;
  let lastPipeIndex = -1;

  // Build a comment/string-stripped copy of the active stage as we go.
  const len = textBeforeCursor.length;
  for (let i = 0; i < len; i++) {
    const ch = textBeforeCursor[i];
    const next = i + 1 < len ? textBeforeCursor[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingleQuote) {
      if (ch === "\\" && i + 1 < len) {
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (inDoubleQuote) {
      if (ch === "\\" && i + 1 < len) {
        i++;
      } else if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (ch === "#" || (ch === "/" && next === "/")) {
      inLineComment = true;
      if (ch === "/") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }
    if (ch === "|") {
      hasPipe = true;
      lastPipeIndex = i;
    }
  }

  if (inSingleQuote || inDoubleQuote || inLineComment || inBlockComment) {
    return { kind: "none", prefix: "" };
  }

  const activeStageRaw = hasPipe ? textBeforeCursor.slice(lastPipeIndex + 1) : textBeforeCursor;
  const activeStage = stripCommentsOutsideStrings(activeStageRaw);
  const trailingMatch = activeStage.match(TRAILING_DOTTED_TOKEN);
  const prefix = trailingMatch ? trailingMatch[1] : "";

  const trimmedStart = activeStage.trimStart();

  // Query start (before any pipe)
  if (!hasPipe) {
    if (trimmedStart.length === 0) {
      return { kind: "query_start", prefix };
    }
    const firstWs = trimmedStart.search(/\s/);
    if (firstWs === -1) {
      return { kind: "query_start", prefix };
    }
    const firstWord = trimmedStart.slice(0, firstWs).toLowerCase();
    if (firstWord === "from") {
      const rest = trimmedStart.slice(firstWs).trimStart();
      // Suggest `events` right after `from ` or while typing the source name
      if (rest.length === 0 || !/\s/.test(rest)) {
        return { kind: "from_source", prefix };
      }
      return { kind: "none", prefix };
    }
    return { kind: "query_start", prefix };
  }

  // After a pipe `|`: if empty or typing the first stage keyword (no whitespace yet)
  if (trimmedStart.length === 0) {
    return { kind: "stage_keyword", prefix };
  }
  const stageFirstWs = trimmedStart.search(/\s/);
  if (stageFirstWs === -1) {
    return { kind: "stage_keyword", prefix };
  }

  const stageKeyword = trimmedStart.slice(0, stageFirstWs).toLowerCase();
  const stageBody = trimmedStart.slice(stageFirstWs);

  if (stageKeyword === "take" || stageKeyword === "limit" || stageKeyword === "offset") {
    return { kind: "take_limit", prefix };
  }

  // Inside any field-accepting stage, typing `attrs.` narrows to ONLY discovered `attrs.*`
  if (/^attrs\./i.test(prefix)) {
    return { kind: "attrs_prefix", prefix };
  }

  switch (stageKeyword) {
    case "where":
      return { kind: "where", prefix };
    case "extend":
    case "project":
      return { kind: "extend_or_project", prefix };
    case "sort":
      return { kind: "sort", prefix };
    case "distinct":
      return { kind: "distinct", prefix };
    case "summarize":
    case "timeseries": {
      const { parenDepth, hasByKeyword, hasNonEmptyBeforeBy } = inspectSummarizeBody(stageBody);
      if (hasByKeyword) {
        return { kind: "summarize_by", prefix };
      }
      if (parenDepth > 0) {
        return { kind: "summarize_agg_arg", prefix };
      }
      return {
        kind: "summarize_agg",
        prefix,
        hasSummarizeExpr: hasNonEmptyBeforeBy,
      };
    }
    case "top":
      return { kind: "sort", prefix };
    default:
      return { kind: "where", prefix };
  }
}

function stripCommentsOutsideStrings(text: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : "";
    if (inLine) {
      if (ch === "\n") {
        inLine = false;
        out += "\n";
      }
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        out += " ";
        i++;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) {
        out += text[++i];
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) {
        out += text[++i];
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "#" || (ch === "/" && next === "/")) {
      inLine = true;
      if (ch === "/") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    out += ch;
  }
  return out;
}

function inspectSummarizeBody(body: string): {
  parenDepth: number;
  hasByKeyword: boolean;
  hasNonEmptyBeforeBy: boolean;
} {
  let parenDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let hasByKeyword = false;
  let hasNonEmptyBeforeBy = false;
  let word = "";

  const flushWord = (terminatedByWhitespace: boolean) => {
    if (!word) return;
    if (parenDepth === 0 && word.toLowerCase() === "by" && terminatedByWhitespace) {
      hasByKeyword = true;
    } else if (!hasByKeyword) {
      hasNonEmptyBeforeBy = true;
    }
    word = "";
  };

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inSingle) {
      if (ch === "\\" && i + 1 < body.length) i++;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && i + 1 < body.length) i++;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      flushWord(false);
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      flushWord(false);
      inDouble = true;
      continue;
    }
    if (/[a-zA-Z0-9_.]/.test(ch)) {
      word += ch;
      continue;
    }
    const isWs = /\s/.test(ch);
    flushWord(isWs);
    if (ch === "(") {
      parenDepth++;
      if (!hasByKeyword) hasNonEmptyBeforeBy = true;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth--;
    }
  }
  flushWord(false);

  return { parenDepth, hasByKeyword, hasNonEmptyBeforeBy };
}

/**
 * Merges custom `attrs.*` attribute keys discovered from `GET /schema/fields`
 * with valid `attrs.*` keys observed in live query result rows. Every key is
 * normalized to `attrs.<key>` and validated with `isLqlIdentifier`.
 */
export function mergeCustomAttributes(
  schemaAttributes?: readonly string[] | null,
  rows?: readonly Record<string, unknown>[] | null,
): string[] {
  const seen = new Set<string>();

  const add = (rawKey: string) => {
    const trimmed = rawKey.trim();
    if (!trimmed) return;
    const normalized = trimmed.startsWith("attrs.") ? trimmed : `attrs.${trimmed}`;
    if (isLqlIdentifier(normalized)) {
      seen.add(normalized);
    }
  };

  if (schemaAttributes) {
    for (const attr of schemaAttributes) {
      if (typeof attr === "string") add(attr);
    }
  }

  if (rows) {
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const attrs = row.attrs;
      if (attrs && typeof attrs === "object" && !Array.isArray(attrs)) {
        collectNestedRowAttrs(attrs as Record<string, unknown>, "attrs", 1, add);
      }
      for (const key of Object.keys(row)) {
        if (key.startsWith("attrs.")) {
          add(key);
        }
      }
    }
  }

  return Array.from(seen).sort();
}

function collectNestedRowAttrs(
  obj: Record<string, unknown>,
  prefix: string,
  depth: number,
  add: (key: string) => void,
): void {
  if (depth > 3) return;
  for (const [key, val] of Object.entries(obj)) {
    const full = `${prefix}.${key}`;
    if (!isLqlIdentifier(full)) continue;
    if (val && typeof val === "object" && !Array.isArray(val) && Object.keys(val).length > 0 && depth < 3) {
      collectNestedRowAttrs(val as Record<string, unknown>, full, depth + 1, add);
      continue;
    }
    add(full);
  }
}
