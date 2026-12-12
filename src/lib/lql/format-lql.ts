/**
 * Formats an LQL query into a readable multi-line pipeline synchronized with
 * the LQL compiler lexer (`lql/src/lexer.rs`):
 * - Splits top-level `|` pipe stages onto separate lines prefixed with `| `.
 * - Preserves `||` logical OR operators and `|` inside parentheses/brackets.
 * - Preserves single- and double-quoted string literals with `\` escapes verbatim.
 * - Preserves `#` line comments on their own line endings so subsequent stages
 *   are never commented out.
 * - Collapses extra horizontal whitespace outside strings and comments.
 * - Returns the input unchanged when blank or when a string literal is unterminated.
 */
export function formatLql(input: string): string {
  if (input.trim().length === 0) {
    return input;
  }

  const lines: string[] = [];
  let current = "";
  let pendingSpace = false;
  let depth = 0;
  let i = 0;
  const len = input.length;

  const appendToken = (token: string) => {
    if (pendingSpace && current.length > 0) {
      current += " ";
    }
    current += token;
    pendingSpace = false;
  };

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

      if (!terminated) {
        return input;
      }

      appendToken(input.slice(i, j));
      i = j;
      continue;
    }

    // `#` line comment (matches lql/src/lexer.rs)
    if (ch === "#") {
      let j = i + 1;
      while (j < len && input[j] !== "\n") {
        j += 1;
      }
      const comment = input.slice(i, j).replace(/[ \t\r]+$/, "");
      if (current.length > 0) {
        current += ` ${comment}`;
        lines.push(current);
        current = "";
      } else {
        lines.push(comment);
      }
      pendingSpace = false;
      i = j;
      continue;
    }

    // Whitespace outside strings and comments
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      while (
        i < len &&
        (input[i] === " " || input[i] === "\t" || input[i] === "\r" || input[i] === "\n")
      ) {
        i += 1;
      }
      if (current.length > 0) {
        pendingSpace = true;
      }
      continue;
    }

    // Pipe (`|`) vs logical OR (`||`)
    if (ch === "|") {
      if (i + 1 < len && input[i + 1] === "|") {
        appendToken("||");
        i += 2;
        continue;
      }

      if (depth === 0) {
        if (current.length > 0) {
          lines.push(current);
        }
        current = "|";
        pendingSpace = true;
        i += 1;
        continue;
      }

      appendToken("|");
      i += 1;
      continue;
    }

    // Track bracket depth so nested pipes are not split as top-level stages
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      appendToken(ch);
      i += 1;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      appendToken(ch);
      i += 1;
      continue;
    }

    appendToken(ch);
    i += 1;
  }

  if (current.length > 0) {
    lines.push(current);
  }

  return lines.join("\n");
}
