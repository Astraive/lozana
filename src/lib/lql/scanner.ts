/**
 * Shared, synchronous TypeScript LQL lexical scanner synchronized with
 * `lql/src/lexer.rs`.
 *
 * Handles:
 * - Single- and double-quoted string literals with `\` escapes and termination tracking
 * - `#` line comments to `\n` or EOF
 * - `||` logical OR distinct from `|` pipeline separator
 * - Nested bracket depth (`()`, `[]`, `{}`)
 * - Word/identifier tokens (`[A-Za-z_][A-Za-z0-9_]*`) for exact keyword boundary matching
 */

export type LqlTokenType =
  | "string"
  | "comment"
  | "whitespace"
  | "or"
  | "pipe"
  | "comma"
  | "open-bracket"
  | "close-bracket"
  | "word"
  | "other";

export interface LqlToken {
  type: LqlTokenType;
  text: string;
  start: number;
  end: number;
  /** Enclosing bracket depth at this token (0 at top level). */
  depth: number;
  /** Only set on `string` tokens; false when EOF is reached before closing quote. */
  terminated?: boolean;
}

function isAsciiWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function isWordStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function isWordContinue(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 // _
  );
}

/**
 * Scan an LQL string into a flat token stream in a single linear pass.
 */
export function scanLql(input: string): LqlToken[] {
  const tokens: LqlToken[] = [];
  const len = input.length;
  let i = 0;
  let depth = 0;

  while (i < len) {
    const ch = input[i];

    // Single- or double-quoted string literal (matches lql/src/lexer.rs read_string)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let terminated = false;

      while (j < len) {
        const inner = input[j];
        if (inner === quote) {
          j += 1;
          terminated = true;
          break;
        }
        if (inner === "\\" && j + 1 < len) {
          j += 2;
        } else {
          j += 1;
        }
      }

      tokens.push({
        type: "string",
        text: input.slice(i, j),
        start: i,
        end: j,
        depth,
        terminated,
      });
      i = j;
      continue;
    }

    // `#` line comment to newline or EOF (matches lql/src/lexer.rs)
    if (ch === "#") {
      let j = i + 1;
      while (j < len && input[j] !== "\n") {
        j += 1;
      }
      tokens.push({
        type: "comment",
        text: input.slice(i, j),
        start: i,
        end: j,
        depth,
      });
      i = j;
      continue;
    }

    // Whitespace
    if (isAsciiWhitespace(ch)) {
      let j = i + 1;
      while (j < len && isAsciiWhitespace(input[j])) {
        j += 1;
      }
      tokens.push({
        type: "whitespace",
        text: input.slice(i, j),
        start: i,
        end: j,
        depth,
      });
      i = j;
      continue;
    }

    // `||` logical OR vs `|` pipeline pipe (matches lql/src/lexer.rs)
    if (ch === "|") {
      if (i + 1 < len && input[i + 1] === "|") {
        tokens.push({
          type: "or",
          text: "||",
          start: i,
          end: i + 2,
          depth,
        });
        i += 2;
      } else {
        tokens.push({
          type: "pipe",
          text: "|",
          start: i,
          end: i + 1,
          depth,
        });
        i += 1;
      }
      continue;
    }

    // Comma delimiter
    if (ch === ",") {
      tokens.push({
        type: "comma",
        text: ",",
        start: i,
        end: i + 1,
        depth,
      });
      i += 1;
      continue;
    }

    // Opening brackets
    if (ch === "(" || ch === "[" || ch === "{") {
      tokens.push({
        type: "open-bracket",
        text: ch,
        start: i,
        end: i + 1,
        depth,
      });
      depth += 1;
      i += 1;
      continue;
    }

    // Closing brackets
    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      tokens.push({
        type: "close-bracket",
        text: ch,
        start: i,
        end: i + 1,
        depth,
      });
      i += 1;
      continue;
    }

    // Identifier or keyword
    if (isWordStart(ch)) {
      let j = i + 1;
      while (j < len && isWordContinue(input[j])) {
        j += 1;
      }
      tokens.push({
        type: "word",
        text: input.slice(i, j),
        start: i,
        end: j,
        depth,
      });
      i = j;
      continue;
    }

    // Any other character
    tokens.push({
      type: "other",
      text: ch,
      start: i,
      end: i + 1,
      depth,
    });
    i += 1;
  }

  return tokens;
}

/**
 * Split `text` on a top-level `|` pipe or `,` comma delimiter while ignoring
 * `||` operators, string literals, `#` line comments, and nested brackets.
 */
export function splitTopLevelByDelimiter(text: string, delimiter: "|" | ","): string[] {
  const targetType: LqlTokenType = delimiter === "|" ? "pipe" : "comma";
  const tokens = scanLql(text);
  const segments: string[] = [];
  let segmentStart = 0;

  for (const token of tokens) {
    if (token.type === targetType && token.depth === 0) {
      segments.push(text.slice(segmentStart, token.start));
      segmentStart = token.end;
    }
  }

  segments.push(text.slice(segmentStart));
  return segments;
}

/**
 * Remove `#` line comments outside string literals while preserving newlines.
 */
export function stripLqlLineComments(text: string): string {
  const tokens = scanLql(text);
  let result = "";
  for (const token of tokens) {
    if (token.type !== "comment") {
      result += token.text;
    }
  }
  return result;
}

/**
 * Returns true if `text` contains a `#` line comment that is not terminated
 * by a subsequent newline character.
 */
export function hasUnclosedLineComment(text: string): boolean {
  const tokens = scanLql(text);
  let unclosed = false;
  for (const token of tokens) {
    if (token.type === "comment") {
      unclosed = true;
    } else if (token.type === "whitespace" && token.text.includes("\n")) {
      unclosed = false;
    }
  }
  return unclosed;
}

/**
 * Find the start offset of the first top-level keyword token matching `keyword`
 * (case-insensitive) with strict leading and trailing word boundaries, ignoring
 * strings, `#` comments, nested brackets, and member access paths (e.g. `foo.by`).
 */
export function findTopLevelWord(text: string, keyword: string): number {
  const target = keyword.toLowerCase();
  const tokens = scanLql(text);

  for (const token of tokens) {
    if (token.type !== "word" || token.depth !== 0) continue;
    if (token.text.toLowerCase() !== target) continue;
    if (token.start > 0) {
      const prev = text[token.start - 1];
      if (isWordContinue(prev) || prev === ".") continue;
    }
    if (token.end < text.length && isWordContinue(text[token.end])) {
      continue;
    }
    return token.start;
  }

  return -1;
}
