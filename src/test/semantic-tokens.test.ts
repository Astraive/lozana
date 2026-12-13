import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());

function readSource(relativePath: string): string {
  return readFileSync(resolve(ROOT, relativePath), "utf8");
}

describe("Semantic CSS tokens and light-mode contrast", () => {
  it("defines surface, warning, log stream, and topology tokens in both :root and .light", () => {
    const css = readSource("src/styles/globals.css");
    const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf(".light {"));
    const lightBlock = css.slice(css.indexOf(".light {"));

    const requiredTokens = [
      "--warning:",
      "--warning-subtle:",
      "--warning-border:",
      "--editor-surface:",
      "--log-surface:",
      "--log-row-hover:",
      "--log-error:",
      "--log-warn:",
      "--log-info:",
      "--log-highlight:",
      "--topology-node-fill:",
      "--topology-node-text:",
      "--topology-label:",
      "--topology-edge:",
      "--topology-edge-active:",
      "--topology-arrow:",
    ];

    for (const token of requiredTokens) {
      expect(rootBlock, `:root missing ${token}`).toContain(token);
      expect(lightBlock, `.light missing ${token}`).toContain(token);
    }
  });

  it("removes hardcoded dark-only color overrides from core observability views", () => {
    const overview = readSource("src/pages/overview.tsx");
    const alerts = readSource("src/pages/alerts.tsx");
    const liveTail = readSource("src/components/live/LiveTailView.tsx");
    const topology = readSource("src/components/topology/ServiceTopologyGraph.tsx");

    expect(overview).not.toContain("#FFF1F1");
    expect(alerts).not.toContain("#FFF1F1");
    expect(liveTail).not.toContain("bg-black/40");
    expect(liveTail).not.toContain("hover:bg-white/10");
    expect(topology).not.toContain("#111827");
  });
});
