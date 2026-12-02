import { describe, expect, it, vi } from "vitest";
import type * as MonacoType from "monaco-editor";

describe("LQL completion provider registration lifecycle", () => {
  // Re-import after resetting modules so each case starts with fresh registration state.
  it("retries when completion registration throws", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const failedRegistration = vi.fn(() => {
      throw new Error("not initialized");
    });
    const completionRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    const hoverRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    const monaco = {
      languages: {
        registerCompletionItemProvider: failedRegistration,
      },
      } as unknown as typeof MonacoType;

    expect(() => registerLqlCompletionProvider(monaco)).toThrow("not initialized");

    monaco.languages.registerCompletionItemProvider = completionRegistration;
    monaco.languages.registerHoverProvider = hoverRegistration;
    registerLqlCompletionProvider(monaco);

    expect(completionRegistration).toHaveBeenCalledOnce();
    expect(hoverRegistration).toHaveBeenCalledOnce();
  });

  it("retries hover registration without duplicating completed completion registration", async () => {
    vi.resetModules();
    const { registerLqlCompletionProvider } = await import("@/lib/lql/completion-provider");
    const completionRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    const failedHoverRegistration = vi.fn(() => {
      throw new Error("hover unavailable");
    });
    const monaco = {
      languages: {
        registerCompletionItemProvider: completionRegistration,
        registerHoverProvider: failedHoverRegistration,
      },
    } as unknown as typeof MonacoType;

    expect(() => registerLqlCompletionProvider(monaco)).toThrow("hover unavailable");

    const hoverRegistration = vi.fn(() => ({ dispose: vi.fn() }));
    monaco.languages.registerHoverProvider = hoverRegistration;
    registerLqlCompletionProvider(monaco);

    expect(completionRegistration).toHaveBeenCalledOnce();
    expect(failedHoverRegistration).toHaveBeenCalledOnce();
    expect(hoverRegistration).toHaveBeenCalledOnce();
  });
});
