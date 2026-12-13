import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function findRoot(): string {
  const fromModule = fileURLToPath(new URL("../../", import.meta.url));
  if (fs.existsSync(path.join(fromModule, "src", "vite-env.d.ts"))) return fromModule;
  return process.cwd();
}

const ROOT = findRoot();
const SRC = path.join(ROOT, "src");

function listSourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listSourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}

const sourceFiles = listSourceFiles(SRC);

/** Map every possible relative module specifier to the source file it resolves to. */
function buildModuleIndex(files: string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const file of files) {
    const rel = path.relative(SRC, file).split(path.sep).join("/");
    const withoutExt = rel.replace(/\.tsx?$/, "");
    index.set(rel, file);
    index.set(withoutExt, file);
    if (path.basename(withoutExt) === "index") {
      const dir = path.dirname(withoutExt);
      if (dir !== ".") index.set(dir, file);
    }
  }
  return index;
}

function isTestFile(file: string): boolean {
  const rel = path.relative(SRC, file).split(path.sep).join("/");
  return rel.startsWith("test/") || /\.test\.tsx?$/.test(rel);
}

const productionFiles = sourceFiles.filter((file) => !isTestFile(file));
const moduleIndex = buildModuleIndex(productionFiles);
const importPattern =
  /(?:import|export)[\s\S]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s*["']([^"']+)["']/g;

function resolveSpecifier(specifier: string, fromFile: string): string | undefined {
  const clean = specifier.split("?")[0];
  let candidate: string;
  if (clean.startsWith("@/")) candidate = clean.slice(2);
  else if (clean.startsWith(".")) {
    const fromRel = path.dirname(path.relative(SRC, fromFile));
    candidate = path.normalize(path.join(fromRel, clean)).split(path.sep).join("/");
  } else return undefined;

  for (const option of [
    candidate,
    `${candidate}.ts`,
    `${candidate}.tsx`,
    `${candidate}/index.ts`,
    `${candidate}/index.tsx`,
  ]) {
    const hit = moduleIndex.get(option);
    if (hit) return hit;
  }
  return undefined;
}

/** Production entry points (browser app, Vite dev collector proxy, ambient env types). */
const PRODUCTION_ROOTS = [
  "app/main.tsx",
  "server/collector-proxy.ts",
  "vite-env.d.ts",
];

function extractPackageName(specifier: string): string | undefined {
  const clean = specifier.split("?")[0];
  if (!clean || clean.startsWith(".") || clean.startsWith("@/") || clean.startsWith("node:")) {
    return undefined;
  }
  const parts = clean.split("/");
  return clean.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function collectReachableGraph(): { reachable: Set<string>; referencedPackages: Set<string> } {
  const reachable = new Set<string>();
  const referencedPackages = new Set<string>();
  const queue = PRODUCTION_ROOTS.map((rel) => path.join(SRC, rel));

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (reachable.has(current) || !fs.existsSync(current)) continue;
    reachable.add(current);

    const text = fs.readFileSync(current, "utf8");
    importPattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = importPattern.exec(text)) !== null) {
      const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
      if (!specifier) continue;
      const pkg = extractPackageName(specifier);
      if (pkg) referencedPackages.add(pkg);
      const target = resolveSpecifier(specifier, current);
      if (target && !reachable.has(target)) queue.push(target);
    }
  }

  return { reachable, referencedPackages };
}

describe("codebase quality cleanup", () => {
  it("keeps exactly one ambient env declaration", () => {
    expect(fs.existsSync(path.join(ROOT, "vite-env.d.ts"))).toBe(false);
    expect(fs.existsSync(path.join(SRC, "vite-env.d.ts"))).toBe(true);
  });

  it("keeps exactly one canonical LozaEvent definition", () => {
    const files = sourceFiles.filter((file) =>
      /interface\s+LozaEvent\b/.test(fs.readFileSync(file, "utf8")),
    );
    expect(files.map((file) => path.relative(ROOT, file))).toEqual(["src/types/event.ts"]);
  });

  it("does not reference the unloaded Geist font family", () => {
    const css = fs.readFileSync(path.join(SRC, "styles/globals.css"), "utf8");
    expect(css).not.toMatch(/Geist/i);
  });

  it("has no production source files unreachable from production roots", () => {
    const { reachable } = collectReachableGraph();
    const unreachable = productionFiles
      .filter((file) => !reachable.has(file))
      .map((file) => path.relative(ROOT, file))
      .sort();
    expect(unreachable).toEqual([]);
  });

  it("removed the dead modules from the flat-refactor cleanup", () => {
    const removed = [
      "src/lib/auth/session.ts",
      "src/lib/api/endpoints.ts",
      "src/lib/dates.ts",
      "src/lib/env.ts",
      "src/lib/url-query-sync.ts",
      "src/config/charts.ts",
      "src/stores/time-range.store.ts",
      "src/lib/lql/wasm.ts",
      "src/types/common.ts",
      "src/types/telemetry.ts",
      "src/components/charts/HeatmapChart.tsx",
      "src/components/charts/loza-bar-chart.tsx",
      "src/components/charts/loza-line-chart.tsx",
      "src/components/common/CopyButton.tsx",
      "src/components/common/JsonViewer.tsx",
      "src/components/common/StatusBadge.tsx",
      "src/components/data/DataTable.tsx",
      "src/components/data/data-table-features.ts",
      "src/components/data/EmptyState.tsx",
      "src/components/data/ErrorState.tsx",
      "src/components/data/LoadingState.tsx",
      "src/components/dashboard/stat-card.tsx",
      "src/components/ui/scroll-area.tsx",
      "src/components/ui/select.tsx",
      "src/components/ui/separator.tsx",
      "src/components/ui/tooltip.tsx",
    ];
    expect(removed.filter((rel) => fs.existsSync(path.join(ROOT, rel)))).toEqual([]);
  });

  it("references every package.json runtime dependency in reachable production code", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const declaredDeps = Object.keys(pkg.dependencies ?? {});
    const { referencedPackages } = collectReachableGraph();

    const globalsCss = fs.readFileSync(path.join(SRC, "styles/globals.css"), "utf8");
    for (const match of globalsCss.matchAll(/@import\s+["']([^"']+)["']/g)) {
      const pkgName = extractPackageName(match[1]);
      if (pkgName) referencedPackages.add(pkgName);
    }

    const unused = declaredDeps.filter((dep) => !referencedPackages.has(dep)).sort();
    expect(unused).toEqual([]);
  });
});
