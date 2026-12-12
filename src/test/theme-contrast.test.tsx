import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buttonVariants } from "@/components/ui/button";
import { badgeVariants } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type RGB = [number, number, number];

function parseHex(hex: string): RGB {
  const clean = hex.trim().replace(/^#/, "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function compositeOver(fg: string, bgHex: string): RGB {
  const bg = parseHex(bgHex);
  const rgbaMatch = fg
    .trim()
    .match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i);
  if (!rgbaMatch) {
    return parseHex(fg);
  }
  const r = Number(rgbaMatch[1]);
  const g = Number(rgbaMatch[2]);
  const b = Number(rgbaMatch[3]);
  const a = Number(rgbaMatch[4]);
  return [
    Math.round(r * a + bg[0] * (1 - a)),
    Math.round(g * a + bg[1] * (1 - a)),
    Math.round(b * a + bg[2] * (1 - a)),
  ];
}

function relativeLuminance([r, g, b]: RGB): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg: RGB, bg: RGB): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  if (!match) {
    throw new Error(`Selector ${selector} not found in globals.css`);
  }
  const tokens: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const tokenMatch = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (tokenMatch) {
      tokens[tokenMatch[1]] = tokenMatch[2].trim();
    }
  }
  return tokens;
}

const globalsCss = readFileSync(
  resolve(process.cwd(), "src/styles/globals.css"),
  "utf8",
);
const themeInline = extractCssBlock(globalsCss, "@theme inline");
const darkTokens = extractCssBlock(globalsCss, ":root");
const lightTokens = extractCssBlock(globalsCss, ".light");

describe("shared theme token contrast (WCAG 2.2 AA)", () => {
  it("maps destructive-foreground in @theme inline", () => {
    expect(themeInline["--color-destructive-foreground"]).toBe(
      "var(--destructive-foreground)",
    );
  });

  it("meets text contrast (>= 4.5:1) for dark theme primary, destructive, muted, and sidebar tokens", () => {
    const bg = parseHex(darkTokens["--background"]);
    const card = parseHex(darkTokens["--card"]);
    const sidebar = parseHex(darkTokens["--sidebar"]);
    const primary = parseHex(darkTokens["--primary"]);
    const primaryFg = parseHex(darkTokens["--primary-foreground"]);
    const destructive = parseHex(darkTokens["--destructive"]);
    const destructiveFg = parseHex(darkTokens["--destructive-foreground"]);
    const mutedFg = parseHex(darkTokens["--muted-foreground"]);
    const sidebarAccentFg = parseHex(darkTokens["--sidebar-accent-foreground"]);

    expect(contrastRatio(primary, bg)).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(primary, card)).toBeGreaterThanOrEqual(6.5);
    expect(contrastRatio(primaryFg, primary)).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(destructiveFg, destructive)).toBeGreaterThanOrEqual(6.5);
    expect(contrastRatio(mutedFg, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(mutedFg, card)).toBeGreaterThanOrEqual(4.5);

    const primaryTintOnSidebar = compositeOver(
      "rgba(183, 132, 255, 0.1)",
      darkTokens["--sidebar"],
    );
    expect(contrastRatio(primary, primaryTintOnSidebar)).toBeGreaterThanOrEqual(6.0);
    expect(contrastRatio(sidebarAccentFg, sidebar)).toBeGreaterThanOrEqual(6.5);
  });

  it("meets text contrast (>= 4.5:1) for light theme primary, destructive, and muted tokens", () => {
    const bg = parseHex(lightTokens["--background"]);
    const card = parseHex(lightTokens["--card"]);
    const primary = parseHex(lightTokens["--primary"]);
    const primaryFg = parseHex(lightTokens["--primary-foreground"]);
    const destructive = parseHex(lightTokens["--destructive"]);
    const destructiveFg = parseHex(lightTokens["--destructive-foreground"]);
    const mutedFg = parseHex(lightTokens["--muted-foreground"]);

    expect(contrastRatio(primaryFg, primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(destructiveFg, destructive)).toBeGreaterThanOrEqual(5.4);
    expect(contrastRatio(mutedFg, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(mutedFg, card)).toBeGreaterThanOrEqual(4.5);
  });

  it("meets non-text contrast (>= 3:1) for input borders and focus rings in both themes", () => {
    const darkBg = parseHex(darkTokens["--background"]);
    const darkCard = parseHex(darkTokens["--card"]);
    const darkInputOnBg = compositeOver(
      darkTokens["--input"],
      darkTokens["--background"],
    );
    const darkInputOnCard = compositeOver(
      darkTokens["--input"],
      darkTokens["--card"],
    );
    const darkRing = parseHex(darkTokens["--ring"]);

    expect(contrastRatio(darkInputOnBg, darkBg)).toBeGreaterThanOrEqual(3.3);
    expect(contrastRatio(darkInputOnCard, darkCard)).toBeGreaterThanOrEqual(3.3);
    expect(contrastRatio(darkRing, darkBg)).toBeGreaterThanOrEqual(6.9);
    expect(contrastRatio(darkRing, darkCard)).toBeGreaterThanOrEqual(6.9);

    const lightBg = parseHex(lightTokens["--background"]);
    const lightCard = parseHex(lightTokens["--card"]);
    const lightInputOnBg = compositeOver(
      lightTokens["--input"],
      lightTokens["--background"],
    );
    const lightInputOnCard = compositeOver(
      lightTokens["--input"],
      lightTokens["--card"],
    );
    const lightRing = parseHex(lightTokens["--ring"]);

    expect(contrastRatio(lightInputOnBg, lightBg)).toBeGreaterThanOrEqual(3.3);
    expect(contrastRatio(lightInputOnCard, lightCard)).toBeGreaterThanOrEqual(3.3);
    expect(contrastRatio(lightRing, lightBg)).toBeGreaterThanOrEqual(3.0);
  });
});

describe("shared UI primitive contrast classes", () => {
  it("uses destructive-foreground and contrast-safe outline hover in Button", () => {
    const destructiveClasses = buttonVariants({ variant: "destructive" });
    expect(destructiveClasses).toContain("text-destructive-foreground");
    expect(destructiveClasses).not.toContain("text-white");

    const outlineClasses = buttonVariants({ variant: "outline" });
    expect(outlineClasses).toContain("hover:bg-accent/15");
    expect(outlineClasses).toContain("hover:text-foreground");
    expect(outlineClasses).toContain("hover:border-accent/50");
    expect(outlineClasses).not.toContain("hover:text-accent-foreground");
  });

  it("uses destructive-foreground in Badge", () => {
    const destructiveClasses = badgeVariants({ variant: "destructive" });
    expect(destructiveClasses).toContain("text-destructive-foreground");
    expect(destructiveClasses).not.toContain("text-white");
  });

  it("preserves border-input and focus-visible:ring-ring on Input and Textarea", () => {
    const inputHtml = renderToStaticMarkup(<Input />);
    expect(inputHtml).toContain("border-input");
    expect(inputHtml).toContain("focus-visible:ring-ring");

    const textareaHtml = renderToStaticMarkup(<Textarea />);
    expect(textareaHtml).toContain("border-input");
    expect(textareaHtml).toContain("focus-visible:ring-ring");
  });
});
