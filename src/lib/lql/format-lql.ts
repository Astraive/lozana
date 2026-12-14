import { scanLql } from "./scanner";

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

  const tokens = scanLql(input);
  const lines: string[] = [];
  let current = "";
  let pendingSpace = false;

  const appendToken = (token: string) => {
    if (pendingSpace && current.length > 0) {
      current += " ";
    }
    current += token;
    pendingSpace = false;
  };

  for (const token of tokens) {
    switch (token.type) {
      case "string": {
        if (!token.terminated) {
          return input;
        }
        appendToken(token.text);
        break;
      }

      case "comment": {
        const comment = token.text.replace(/[ \t\r]+$/, "");
        if (current.length > 0) {
          current += ` ${comment}`;
          lines.push(current);
          current = "";
        } else {
          lines.push(comment);
        }
        pendingSpace = false;
        break;
      }

      case "whitespace": {
        if (current.length > 0) {
          pendingSpace = true;
        }
        break;
      }

      case "or": {
        appendToken("||");
        break;
      }

      case "pipe": {
        if (token.depth === 0) {
          if (current.length > 0) {
            lines.push(current);
          }
          current = "|";
          pendingSpace = true;
        } else {
          appendToken("|");
        }
        break;
      }

      default: {
        appendToken(token.text);
        break;
      }
    }
  }

  if (current.length > 0) {
    lines.push(current);
  }

  return lines.join("\n");
}
