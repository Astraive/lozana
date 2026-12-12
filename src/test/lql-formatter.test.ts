import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";
import { formatLql } from "@/lib/lql/format-lql";
import { PRESET_SNIPPETS } from "@/stores/query.store";

describe("formatLql", () => {
  it("formats every single-line preset snippet into pipe-aligned stages", () => {
    for (const preset of PRESET_SNIPPETS) {
      const formatted = formatLql(preset.query);
      const lines = formatted.split("\n");

      expect(lines.length).toBeGreaterThan(1);
      expect(lines[0]).toBe("from events");
      for (const stageLine of lines.slice(1)) {
        expect(stageLine.startsWith("| ")).toBe(true);
      }
      // Idempotent on every preset
      expect(formatLql(formatted)).toBe(formatted);
    }

    const slowEndpoints = PRESET_SNIPPETS.find((s) => s.id === "slow-endpoints");
    expect(slowEndpoints).toBeDefined();
    expect(formatLql(slowEndpoints!.query)).toBe(
      [
        "from events",
        '| where route != ""',
        "| summarize event_count = count(), p50_duration_ms = p50(duration_ms), p95_duration_ms = p95(duration_ms), p99_duration_ms = p99(duration_ms) by route",
        "| sort p95_duration_ms desc",
        "| take 20",
      ].join("\n")
    );
  });

  it("preserves # line comments without commenting out subsequent pipe stages", () => {
    const query = [
      "# Error rate query",
      "from events # source table",
      "# Filter errors",
      '| where level = "error" # only errors | still comment',
      "| take 50",
    ].join("\n");

    const formatted = formatLql(query);
    expect(formatted).toBe(
      [
        "# Error rate query",
        "from events # source table",
        "# Filter errors",
        '| where level = "error" # only errors | still comment',
        "| take 50",
      ].join("\n")
    );
    expect(formatted).not.toContain("//");
    expect(formatted).not.toContain("/*");
    expect(formatted).not.toContain(";");
    expect(formatLql(formatted)).toBe(formatted);
  });

  it("keeps code on the next line separate after a trailing # comment", () => {
    const query = [
      "from events # base source",
      '| where level = "error" # errors only',
      '  or level = "fatal"',
      "| take 10",
    ].join("\n");

    expect(formatLql(query)).toBe(
      [
        "from events # base source",
        '| where level = "error" # errors only',
        'or level = "fatal"',
        "| take 10",
      ].join("\n")
    );
  });

  it("preserves escaped strings containing |, #, and extra spaces", () => {
    const doubleQuoted =
      'from   events | where message = "a  |  b # not a comment \\"quoted | pipe\\" \\\\" | take 10';
    expect(formatLql(doubleQuoted)).toBe(
      [
        "from events",
        '| where message = "a  |  b # not a comment \\"quoted | pipe\\" \\\\"',
        "| take 10",
      ].join("\n")
    );

    const singleQuoted =
      "from events | where message = 'it\\'s  |  fine # keep' | take 5";
    expect(formatLql(singleQuoted)).toBe(
      [
        "from events",
        "| where message = 'it\\'s  |  fine # keep'",
        "| take 5",
      ].join("\n")
    );
  });

  it("does not split || logical OR operators or pipes inside parentheses", () => {
    const query =
      'from events | where level = "error" || level = "fatal" | where match(route, (a | b)) | take 25';
    expect(formatLql(query)).toBe(
      [
        "from events",
        '| where level = "error" || level = "fatal"',
        "| where match(route, (a | b))",
        "| take 25",
      ].join("\n")
    );
  });

  it("collapses extra horizontal spaces outside strings and comments", () => {
    const query = "  from    events\t\t|   where   status_code   >=   500   |   limit    100  ";
    expect(formatLql(query)).toBe(
      ["from events", "| where status_code >= 500", "| limit 100"].join("\n")
    );
  });

  it("returns blank or unterminated-string queries unchanged", () => {
    expect(formatLql("")).toBe("");
    expect(formatLql("   \n\t  ")).toBe("   \n\t  ");

    const unterminatedDouble = 'from events | where msg = "oops | take 5';
    expect(formatLql(unterminatedDouble)).toBe(unterminatedDouble);

    const unterminatedSingle = "from events | where msg = 'oops | take 5";
    expect(formatLql(unterminatedSingle)).toBe(unterminatedSingle);

    const trailingBackslash = 'from events | where msg = "oops\\';
    expect(formatLql(trailingBackslash)).toBe(trailingBackslash);
  });
});

describe("registerLqlLanguage formatter and comment configuration", () => {
  it("registers DocumentFormattingEditProvider once and configures # comments", async () => {
    vi.resetModules();
    const { registerLqlLanguage, LQL_LANGUAGE_ID } = await import("@/lib/lql/monaco-lql");

    const register = vi.fn();
    const setMonarchTokensProvider = vi.fn();
    const setLanguageConfiguration = vi.fn();
    const registerDocumentFormattingEditProvider = vi.fn<
      (
        languageId: string,
        provider: MonacoType.languages.DocumentFormattingEditProvider
      ) => MonacoType.IDisposable
    >(() => ({ dispose: vi.fn() }));
    const defineTheme = vi.fn();

    const monaco = {
      languages: {
        register,
        setMonarchTokensProvider,
        setLanguageConfiguration,
        registerDocumentFormattingEditProvider,
      },
      editor: {
        defineTheme,
      },
    } as unknown as typeof MonacoType;

    registerLqlLanguage(monaco);
    registerLqlLanguage(monaco);

    expect(register).toHaveBeenCalledOnce();
    expect(registerDocumentFormattingEditProvider).toHaveBeenCalledOnce();
    expect(registerDocumentFormattingEditProvider).toHaveBeenCalledWith(
      LQL_LANGUAGE_ID,
      expect.objectContaining({
        provideDocumentFormattingEdits: expect.any(Function),
      })
    );

    // Verify # comment configuration (no // or /* */)
    expect(setLanguageConfiguration).toHaveBeenCalledWith(
      LQL_LANGUAGE_ID,
      expect.objectContaining({
        comments: {
          lineComment: "#",
        },
      })
    );
    const languageConfig = setLanguageConfiguration.mock.calls[0][1];
    expect(languageConfig.comments.blockComment).toBeUndefined();

    // Verify Monarch tokenizer uses # comments
    const monarchGrammar = setMonarchTokensProvider.mock.calls[0][1];
    expect(monarchGrammar.tokenizer.comment).toBeUndefined();
    const commentRule = monarchGrammar.tokenizer.whitespace.find(
      (rule: unknown[]) => rule[1] === "comment"
    );
    expect(commentRule).toBeDefined();
    expect((commentRule[0] as RegExp).test("# lql comment")).toBe(true);
    expect((commentRule[0] as RegExp).test("// not lql")).toBe(false);

    // Verify provideDocumentFormattingEdits behavior
    const provider = registerDocumentFormattingEditProvider.mock.calls[0][1];
    const fullRange = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 35,
    };

    const unformattedModel = {
      getValue: () => "from events | limit 100",
      getFullModelRange: () => fullRange,
    } as unknown as MonacoType.editor.ITextModel;

    const edits = provider.provideDocumentFormattingEdits(
      unformattedModel,
      { insertSpaces: true, tabSize: 2 },
      {} as MonacoType.CancellationToken
    );
    expect(edits).toEqual([
      {
        range: fullRange,
        text: "from events\n| limit 100",
      },
    ]);

    const alreadyFormattedModel = {
      getValue: () => "from events\n| limit 100",
      getFullModelRange: () => fullRange,
    } as unknown as MonacoType.editor.ITextModel;

    const noEdits = provider.provideDocumentFormattingEdits(
      alreadyFormattedModel,
      { insertSpaces: true, tabSize: 2 },
      {} as MonacoType.CancellationToken
    );
    expect(noEdits).toEqual([]);
  });
});
