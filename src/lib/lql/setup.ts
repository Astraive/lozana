import type * as MonacoType from "monaco-editor";
import { registerLqlLanguage } from "./monaco-lql";
import { registerLqlCompletionProvider } from "./completion-provider";

/**
 * Registers the LQL language grammar, themes, completion provider, and hover
 * documentation on a Monaco instance. Safe to invoke from any editor `onMount`.
 */
export function initializeLqlMonaco(
  monaco: typeof MonacoType,
  getCustomAttributes?: () => string[]
): void {
  registerLqlLanguage(monaco);
  registerLqlCompletionProvider(monaco, getCustomAttributes);
}
