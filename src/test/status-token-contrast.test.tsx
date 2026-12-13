import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { badgeVariants } from "@/components/ui/badge";
import { StatusBanner } from "@/components/ui/status-banner";

type RGB = [number, number, number];

function parseHex(hex: string): RGB {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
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

const STATUS_NAMES = [
  "status-error",
  "status-warning",
  "status-success",
  "status-info",
  "status-accent",
  "status-high",
] as const;

const CODE_SURFACE_TOKENS = [
  "--surface-code",
  "--surface-code-foreground",
  "--surface-code-error",
  "--surface-code-border",
] as const;

describe("semantic status tokens (WCAG 2.2 AA)", () => {
  it("exposes all semantic status and code surface tokens in @theme inline", () => {
    for (const status of STATUS_NAMES) {
      expect(themeInline[`--color-${status}`]).toBe(`var(--${status})`);
      expect(themeInline[`--color-${status}-surface`]).toBe(`var(--${status}-surface)`);
      expect(themeInline[`--color-${status}-border`]).toBe(`var(--${status}-border)`);
    }
    for (const token of CODE_SURFACE_TOKENS) {
      const name = token.slice(2);
      expect(themeInline[`--color-${name}`]).toBe(`var(${token})`);
    }
  });

  for (const [themeName, tokens] of [
    ["dark (:root)", darkTokens],
    ["light (.light)", lightTokens],
  ] as const) {
    describe(`${themeName} theme`, () => {
      const bg = parseHex(tokens["--background"]);
      const card = parseHex(tokens["--card"]);
      const mutedFg = parseHex(tokens["--muted-foreground"]);

      it("meets WCAG 1.4.3 (>= 4.5:1) for every status foreground on card, background, and matching surface", () => {
        for (const status of STATUS_NAMES) {
          const fg = parseHex(tokens[`--${status}`]);
          const surface = parseHex(tokens[`--${status}-surface`]);

          expect(
            contrastRatio(fg, card),
            `${themeName} --${status} on --card`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(fg, bg),
            `${themeName} --${status} on --background`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(fg, surface),
            `${themeName} --${status} on --${status}-surface`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("meets WCAG 1.4.3 (>= 4.5:1) for --muted-foreground on every status surface and code surface", () => {
        for (const status of STATUS_NAMES) {
          const surface = parseHex(tokens[`--${status}-surface`]);
          expect(
            contrastRatio(mutedFg, surface),
            `${themeName} --muted-foreground on --${status}-surface`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        const codeSurface = parseHex(tokens["--surface-code"]);
        expect(
          contrastRatio(mutedFg, codeSurface),
          `${themeName} --muted-foreground on --surface-code`,
        ).toBeGreaterThanOrEqual(4.5);
      });

      it("meets WCAG 1.4.3 (>= 4.5:1) for code surface foreground and error text", () => {
        const codeSurface = parseHex(tokens["--surface-code"]);
        const codeFg = parseHex(tokens["--surface-code-foreground"]);
        const codeError = parseHex(tokens["--surface-code-error"]);

        expect(
          contrastRatio(codeFg, codeSurface),
          `${themeName} --surface-code-foreground on --surface-code`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(codeError, codeSurface),
          `${themeName} --surface-code-error on --surface-code`,
        ).toBeGreaterThanOrEqual(4.5);
      });

      it("meets WCAG 1.4.11 (>= 3:1) non-text contrast for every status border and code border", () => {
        for (const status of STATUS_NAMES) {
          const border = parseHex(tokens[`--${status}-border`]);
          const surface = parseHex(tokens[`--${status}-surface`]);

          expect(
            contrastRatio(border, card),
            `${themeName} --${status}-border on --card`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(border, surface),
            `${themeName} --${status}-border on --${status}-surface`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        const codeSurface = parseHex(tokens["--surface-code"]);
        const codeBorder = parseHex(tokens["--surface-code-border"]);
        expect(
          contrastRatio(codeBorder, card),
          `${themeName} --surface-code-border on --card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(codeBorder, codeSurface),
          `${themeName} --surface-code-border on --surface-code`,
        ).toBeGreaterThanOrEqual(3.0);
      });
    });
  }
});

describe("semantic Badge and StatusBanner primitives", () => {
  it("maps semantic Badge variants to status token classes", () => {
    const expected = {
      success: "text-status-success",
      warning: "text-status-warning",
      error: "text-status-error",
      info: "text-status-info",
      accent: "text-status-accent",
      high: "text-status-high",
    } as const;

    for (const [variant, expectedClass] of Object.entries(expected) as Array<
      [keyof typeof expected, string]
    >) {
      const classes = badgeVariants({ variant });
      expect(classes).toContain(expectedClass);
      expect(classes).toContain(`bg-${expectedClass.replace("text-", "")}-surface`);
      expect(classes).toContain(`border-${expectedClass.replace("text-", "")}-border`);
    }
  });

  it("renders StatusBanner with semantic role and surface classes across layouts", () => {
    const stripHtml = renderToStaticMarkup(
      <StatusBanner variant="error" layout="strip" title="Connection error" />,
    );
    expect(stripHtml).toContain('role="alert"');
    expect(stripHtml).toContain("bg-status-error-surface");
    expect(stripHtml).toContain("border-status-error-border");
    expect(stripHtml).toContain("text-status-error");

    const cardHtml = renderToStaticMarkup(
      <StatusBanner
        variant="error"
        layout="card"
        title="Live tail connection failed"
        description="Unable to connect"
      />,
    );
    expect(cardHtml).toContain('role="alert"');
    expect(cardHtml).toContain("bg-status-error-surface");
    expect(cardHtml).toContain("Live tail connection failed");

    const infoHtml = renderToStaticMarkup(
      <StatusBanner variant="info" title="Stream ready" />,
    );
    expect(infoHtml).toContain('role="status"');
    expect(infoHtml).toContain("bg-status-info-surface");
  });
});
