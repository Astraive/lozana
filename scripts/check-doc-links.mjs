#!/usr/bin/env node
// Validates relative markdown links and HTML src/href paths in README.md and docs/.
// Runs with plain Node or Bun — no third-party dependencies required.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");

const MD_LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;
const HTML_ATTR_RE = /\b(?:src|href)=["']([^"']+)["']/gi;
const SKIP_PREFIXES = ["http://", "https://", "#", "mailto:", "data:"];

function listDocFiles(root) {
  const files = [];
  const readme = join(root, "README.md");
  if (existsSync(readme)) {
    files.push(readme);
  }
  const docsDir = join(root, "docs");
  if (existsSync(docsDir)) {
    const stack = [docsDir];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
          if ([".git", "node_modules", "dist"].includes(entry.name)) continue;
          stack.push(full);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          files.push(full);
        }
      }
    }
  }
  return files.sort();
}

function normalizeTarget(raw) {
  const trimmed = raw.trim().split(/\s+/)[0];
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (SKIP_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return null;
  }
  const withoutAnchor = trimmed.split("#", 1)[0].replace(/%20/g, " ");
  return withoutAnchor || null;
}

export function checkDocLinks(root = DEFAULT_ROOT) {
  const files = listDocFiles(root);
  const broken = [];
  let total = 0;

  for (const filePath of files) {
    const relFile = relative(root, filePath).split("\\").join("/");
    const fileDir = dirname(filePath);
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/);

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const lineNum = index + 1;

      for (const regex of [MD_LINK_RE, HTML_ATTR_RE]) {
        regex.lastIndex = 0;
        let match;
        while ((match = regex.exec(line)) !== null) {
          const target = normalizeTarget(match[1]);
          if (!target) continue;
          total += 1;
          const resolved = resolve(fileDir, target);
          if (!existsSync(resolved)) {
            broken.push(`${relFile}:${lineNum} -> ${target}`);
          }
        }
      }
    }
  }

  return { total, broken };
}

function main() {
  const rootArg = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  const { total, broken } = checkDocLinks(rootArg);

  for (const entry of broken) {
    console.log(`BROKEN: ${entry}`);
  }
  console.log(`Checked ${total} links`);
  if (broken.length > 0) {
    console.log(`BROKEN: ${broken.length} broken link(s) found`);
    process.exit(1);
  }
  console.log("OK: All links valid");
}

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main();
}
