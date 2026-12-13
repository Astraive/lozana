#!/usr/bin/env node
// Syncs or verifies Lozana's committed LQL language manifest against the Rust LQL compiler.
// Usage:
//   node scripts/sync-lql-manifest.mjs --lql-dir ../lql
//   node scripts/sync-lql-manifest.mjs --lql-bin /path/to/lql
//   node scripts/sync-lql-manifest.mjs --input /path/to/manifest.json
//   node scripts/sync-lql-manifest.mjs --check [--lql-dir ../lql | --lql-bin ... | --input ...]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");
export const DEFAULT_OUTPUT = resolve(DEFAULT_ROOT, "src/lib/lql/lql-manifest.generated.ts");

const MARKER_START = "export const LQL_MANIFEST: LqlLanguageManifest = ";
const MARKER_END = ";\n";

const FORBIDDEN_FUNCTIONS = new Set(["lower", "upper", "concat", "format"]);
const FORBIDDEN_INFIX_OPERATORS = new Set(["like"]);
const FORBIDDEN_COMPARISON_OPERATORS = new Set(["=="]);

function parseArgs(argv) {
  const opts = {
    check: false,
    lqlBin: process.env.LQL_BIN || null,
    lqlDir: process.env.LQL_REPO_DIR || null,
    input: null,
    output: DEFAULT_OUTPUT,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--lql-bin") {
      opts.lqlBin = argv[++i] || null;
    } else if (arg === "--lql-dir") {
      opts.lqlDir = argv[++i] || null;
    } else if (arg === "--input") {
      opts.input = argv[++i] || null;
    } else if (arg === "--output") {
      opts.output = resolve(argv[++i] || DEFAULT_OUTPUT);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return ["manifest must be a JSON object"];
  }

  if (manifest.schema_version !== "1") {
    errors.push(`unexpected schema_version: ${String(manifest.schema_version)}`);
  }
  if (typeof manifest.lql_version !== "string" || manifest.lql_version.length === 0) {
    errors.push("lql_version must be a non-empty string");
  }

  if (manifest.comments?.line !== "#") {
    errors.push(`comments.line must be "#", got ${JSON.stringify(manifest.comments?.line)}`);
  }
  if (manifest.comments?.block !== null) {
    errors.push(`comments.block must be null, got ${JSON.stringify(manifest.comments?.block)}`);
  }

  if (manifest.parameters?.prefix !== "$") {
    errors.push(`parameters.prefix must be "$", got ${JSON.stringify(manifest.parameters?.prefix)}`);
  }
  if (typeof manifest.parameters?.pattern !== "string" || manifest.parameters.pattern.length === 0) {
    errors.push("parameters.pattern must be a non-empty string");
  }

  for (const key of ["keywords", "aggregates", "duration_units"]) {
    if (!Array.isArray(manifest[key]) || manifest[key].length === 0) {
      errors.push(`${key} must be a non-empty array`);
    }
  }

  const operators = manifest.operators;
  if (!operators || typeof operators !== "object") {
    errors.push("operators must be an object");
  } else {
    for (const key of ["infix", "comparison", "logical", "arithmetic"]) {
      if (!Array.isArray(operators[key]) || operators[key].length === 0) {
        errors.push(`operators.${key} must be a non-empty array`);
      }
    }
    if (operators.pipe !== "|") {
      errors.push(`operators.pipe must be "|", got ${JSON.stringify(operators.pipe)}`);
    }
    for (const op of operators.infix || []) {
      if (FORBIDDEN_INFIX_OPERATORS.has(op)) {
        errors.push(`unsupported infix operator present: ${op}`);
      }
    }
    for (const op of operators.comparison || []) {
      if (FORBIDDEN_COMPARISON_OPERATORS.has(op)) {
        errors.push(`unsupported comparison operator present: ${op}`);
      }
    }
  }

  if (!Array.isArray(manifest.aliases) || manifest.aliases.length === 0) {
    errors.push("aliases must be a non-empty array");
  } else {
    for (const entry of manifest.aliases) {
      if (
        typeof entry?.alias !== "string" ||
        typeof entry?.canonical !== "string" ||
        !["keyword", "operator", "aggregate"].includes(entry?.category)
      ) {
        errors.push(`invalid alias entry: ${JSON.stringify(entry)}`);
      }
    }
  }

  if (!Array.isArray(manifest.functions) || manifest.functions.length === 0) {
    errors.push("functions must be a non-empty array");
  } else {
    for (const fn of manifest.functions) {
      if (typeof fn?.name !== "string" || fn.name.length === 0) {
        errors.push(`invalid function entry: ${JSON.stringify(fn)}`);
        continue;
      }
      if (FORBIDDEN_FUNCTIONS.has(fn.name)) {
        errors.push(`unsupported function present: ${fn.name}`);
      }
      const arity = fn.arity;
      if (
        !arity ||
        (arity.kind === "exact" && typeof arity.count !== "number") ||
        (arity.kind === "range" && (typeof arity.min !== "number" || typeof arity.max !== "number")) ||
        (arity.kind === "at_least" && typeof arity.min !== "number") ||
        !["exact", "range", "at_least"].includes(arity.kind)
      ) {
        errors.push(`invalid arity for function ${fn.name}: ${JSON.stringify(arity)}`);
      }
      const returns = fn.returns;
      if (
        !returns ||
        (returns.kind === "fixed" && typeof returns.value_type !== "string") ||
        (returns.kind === "arg" && typeof returns.index !== "number") ||
        !["fixed", "arg"].includes(returns.kind)
      ) {
        errors.push(`invalid return type for function ${fn.name}: ${JSON.stringify(returns)}`);
      }
    }
  }

  if (!Array.isArray(manifest.canonical_fields) || manifest.canonical_fields.length === 0) {
    errors.push("canonical_fields must be a non-empty array");
  } else {
    for (const field of manifest.canonical_fields) {
      if (
        typeof field?.name !== "string" ||
        typeof field?.field_type !== "string" ||
        typeof field?.nullable !== "boolean" ||
        typeof field?.structured !== "boolean" ||
        typeof field?.physical?.storage !== "string"
      ) {
        errors.push(`invalid canonical field entry: ${JSON.stringify(field)}`);
      }
    }
  }

  return errors;
}

export function renderManifestModule(manifest) {
  const json = JSON.stringify(manifest, null, 2);
  return [
    "// @generated by scripts/sync-lql-manifest.mjs — do not edit manually.",
    "// Refresh with: node scripts/sync-lql-manifest.mjs --lql-dir ../lql",
    "",
    "export type LqlArity =",
    '  | { readonly kind: "exact"; readonly count: number }',
    '  | { readonly kind: "range"; readonly min: number; readonly max: number }',
    '  | { readonly kind: "at_least"; readonly min: number };',
    "",
    "export type LqlReturnType =",
    '  | { readonly kind: "fixed"; readonly value_type: string }',
    '  | { readonly kind: "arg"; readonly index: number };',
    "",
    "export interface LqlFunctionManifest {",
    "  readonly name: string;",
    "  readonly arity: LqlArity;",
    "  readonly returns: LqlReturnType;",
    "}",
    "",
    "export interface LqlAliasEntry {",
    "  readonly alias: string;",
    "  readonly canonical: string;",
    '  readonly category: "keyword" | "operator" | "aggregate";',
    "}",
    "",
    "export interface LqlCanonicalFieldManifest {",
    "  readonly name: string;",
    "  readonly field_type: string;",
    "  readonly nullable: boolean;",
    "  readonly structured: boolean;",
    "  readonly physical: {",
    "    readonly storage: string;",
    "  };",
    "}",
    "",
    "export interface LqlLanguageManifest {",
    "  readonly schema_version: string;",
    "  readonly lql_version: string;",
    "  readonly comments: {",
    "    readonly line: string;",
    "    readonly block: readonly [string, string] | null;",
    "  };",
    "  readonly parameters: {",
    "    readonly prefix: string;",
    "    readonly pattern: string;",
    "  };",
    "  readonly keywords: readonly string[];",
    "  readonly aggregates: readonly string[];",
    "  readonly operators: {",
    "    readonly infix: readonly string[];",
    "    readonly comparison: readonly string[];",
    "    readonly logical: readonly string[];",
    "    readonly arithmetic: readonly string[];",
    "    readonly pipe: string;",
    "  };",
    "  readonly aliases: readonly LqlAliasEntry[];",
    "  readonly duration_units: readonly string[];",
    "  readonly functions: readonly LqlFunctionManifest[];",
    "  readonly canonical_fields: readonly LqlCanonicalFieldManifest[];",
    "}",
    "",
    `${MARKER_START}${json}${MARKER_END}`,
  ].join("\n");
}

function loadManifestFromCompiler(opts) {
  if (opts.input) {
    const raw = readFileSync(resolve(opts.input), "utf8");
    return JSON.parse(raw);
  }
  if (opts.lqlBin) {
    const stdout = execFileSync(opts.lqlBin, ["manifest", "--json"], {
      encoding: "utf8",
    });
    return JSON.parse(stdout);
  }
  const candidateDir = opts.lqlDir || resolve(DEFAULT_ROOT, "../lql");
  if (existsSync(resolve(candidateDir, "Cargo.toml"))) {
    const stdout = execFileSync(
      "cargo",
      ["run", "--quiet", "--bin", "lql", "--", "manifest", "--json"],
      { cwd: resolve(candidateDir), encoding: "utf8" }
    );
    return JSON.parse(stdout);
  }
  return null;
}

function parseCommittedManifest(filePath) {
  const source = readFileSync(filePath, "utf8");
  const startIdx = source.indexOf(MARKER_START);
  if (startIdx === -1) {
    throw new Error(`Could not find manifest marker in ${filePath}`);
  }
  const endIdx = source.lastIndexOf(MARKER_END);
  if (endIdx === -1 || endIdx <= startIdx) {
    throw new Error(`Could not find manifest terminator in ${filePath}`);
  }
  const jsonText = source.slice(startIdx + MARKER_START.length, endIdx);
  return { source, manifest: JSON.parse(jsonText) };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const hasExplicitSource = Boolean(opts.input || opts.lqlBin || opts.lqlDir);

  if (opts.check) {
    if (!existsSync(opts.output)) {
      console.error(`[lql-manifest] FAIL: missing generated manifest at ${opts.output}`);
      process.exit(1);
    }

    const { source: committedSource, manifest: committedManifest } = parseCommittedManifest(opts.output);
    const committedErrors = validateManifest(committedManifest);
    if (committedErrors.length > 0) {
      console.error("[lql-manifest] FAIL: committed manifest validation failed:");
      for (const err of committedErrors) console.error(`  - ${err}`);
      process.exit(1);
    }

    const canonicalCommitted = renderManifestModule(committedManifest);
    if (committedSource !== canonicalCommitted) {
      console.error(
        `[lql-manifest] FAIL: ${opts.output} formatting drifted from generator output. Re-run sync-lql-manifest.mjs.`
      );
      process.exit(1);
    }

    if (hasExplicitSource) {
      const liveManifest = loadManifestFromCompiler(opts);
      if (!liveManifest) {
        console.error("[lql-manifest] FAIL: could not load manifest from specified LQL compiler source");
        process.exit(1);
      }
      const liveErrors = validateManifest(liveManifest);
      if (liveErrors.length > 0) {
        console.error("[lql-manifest] FAIL: live compiler manifest validation failed:");
        for (const err of liveErrors) console.error(`  - ${err}`);
        process.exit(1);
      }
      const expectedSource = renderManifestModule(liveManifest);
      if (committedSource !== expectedSource) {
        console.error(
          `[lql-manifest] FAIL: committed manifest differs from live LQL compiler export. Run "node scripts/sync-lql-manifest.mjs --lql-dir <lql-repo>" to update.`
        );
        process.exit(1);
      }
      console.log(
        `[lql-manifest] PASS: committed manifest matches LQL v${liveManifest.lql_version} compiler export (${liveManifest.functions.length} functions, ${liveManifest.aggregates.length} aggregates, ${liveManifest.aliases.length} aliases, ${liveManifest.canonical_fields.length} canonical fields).`
      );
      return;
    }

    console.log(
      `[lql-manifest] PASS: committed manifest schema is valid (LQL v${committedManifest.lql_version}: ${committedManifest.functions.length} functions, ${committedManifest.aggregates.length} aggregates, ${committedManifest.aliases.length} aliases, ${committedManifest.canonical_fields.length} canonical fields).`
    );
    return;
  }

  const manifest = loadManifestFromCompiler(opts);
  if (!manifest) {
    console.error(
      "[lql-manifest] FAIL: could not locate LQL compiler. Pass --lql-dir <path>, --lql-bin <path>, or --input <manifest.json>."
    );
    process.exit(1);
  }
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    console.error("[lql-manifest] FAIL: compiler manifest validation failed:");
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  const rendered = renderManifestModule(manifest);
  writeFileSync(opts.output, rendered, "utf8");
  console.log(
    `[lql-manifest] Wrote ${opts.output} from LQL v${manifest.lql_version} (${manifest.functions.length} functions, ${manifest.aggregates.length} aggregates, ${manifest.aliases.length} aliases, ${manifest.canonical_fields.length} canonical fields).`
  );
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
