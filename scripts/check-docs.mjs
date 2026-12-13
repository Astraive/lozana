#!/usr/bin/env node
// Verifies that Lozana documentation stays aligned with Vite config, Dockerfile,
// vite-env.d.ts, React Router routes, src/ layout, and repository links.
// Runs with plain Node — no project dependencies required.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");

export const ENV_DOC_FILES = [".env.example", "README.md", "docs/ports.md"];
export const LINK_DOC_FILES = ["README.md", "docs/ports.md", "CLAUDE.md"];
export const DECLARATION_FILE = "src/vite-env.d.ts";
export const VITE_CONFIG_FILE = "vite.config.ts";
export const DOCKERFILE = "Dockerfile";
export const APP_ROUTER_FILE = "src/app/app.tsx";

const ANY_VITE = /VITE_[A-Z0-9_]+/g;
const SECRET_SEGMENTS = new Set([
  "KEY",
  "SECRET",
  "TOKEN",
  "PASSWORD",
  "PASSWD",
  "CREDENTIAL",
  "CREDENTIALS",
]);

function isSecretName(name) {
  return name.split("_").some((part) => SECRET_SEGMENTS.has(part));
}

function readText(root, relPath) {
  const full = join(root, relPath);
  if (!existsSync(full)) return null;
  return readFileSync(full, "utf8");
}

function extractSection(markdown, headingTitle) {
  const lines = markdown.split(/\r?\n/);
  const headingRegex = new RegExp(`^##\\s+${headingTitle}\\s*$`, "i");
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (headingRegex.test(lines[i])) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

function extractCodeBlocks(markdown) {
  const blocks = [];
  const regex = /```[^\n]*\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(regex)) {
    blocks.push(match[1]);
  }
  return blocks;
}

function stripCode(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]+`/g, "");
}

function checkDevPort(root, problems) {
  const viteConfig = readText(root, VITE_CONFIG_FILE);
  if (viteConfig === null) {
    problems.push(`missing ${VITE_CONFIG_FILE}`);
    return null;
  }

  const serverPortMatch = viteConfig.match(/server\s*:\s*\{[\s\S]*?port\s*:\s*(\d+)/);
  if (!serverPortMatch) {
    problems.push(`could not determine server.port from ${VITE_CONFIG_FILE}`);
    return null;
  }
  const devPort = Number.parseInt(serverPortMatch[1], 10);

  const readme = readText(root, "README.md");
  if (readme !== null) {
    const expectedUrl = `http://localhost:${devPort}`;
    if (!readme.includes(expectedUrl)) {
      problems.push(`README.md does not reference dev server URL ${expectedUrl}`);
    }
    const devSection = extractSection(readme, "Development");
    if (devSection !== null) {
      for (const match of devSection.matchAll(/http:\/\/localhost:(\d+)/g)) {
        const foundPort = Number.parseInt(match[1], 10);
        if (foundPort !== devPort) {
          problems.push(
            `README.md Development section references port ${foundPort}, expected ${devPort} from ${VITE_CONFIG_FILE}`
          );
        }
      }
    }
    if (devPort !== 5173 && readme.includes("http://localhost:5173")) {
      problems.push(
        `README.md references stale Vite default port 5173 instead of ${devPort}`
      );
    }
  }

  const portsDoc = readText(root, "docs/ports.md");
  if (portsDoc !== null) {
    const devPortRow = new RegExp(`^\\|\\s*${devPort}\\s*\\|.*dev server`, "im");
    if (!devPortRow.test(portsDoc)) {
      problems.push(
        `docs/ports.md does not document dev server port ${devPort} from ${VITE_CONFIG_FILE}`
      );
    }
  }

  return devPort;
}

function checkPerFileEnvVars(root, problems) {
  const declText = readText(root, DECLARATION_FILE);
  if (declText === null) {
    problems.push(`missing ${DECLARATION_FILE}`);
    return [];
  }

  const declared = [...new Set([...declText.matchAll(ANY_VITE)].map((m) => m[0]))].sort();

  for (const docFile of ENV_DOC_FILES) {
    const text = readText(root, docFile);
    if (text === null) {
      problems.push(`missing documentation file: ${docFile}`);
      continue;
    }
    const present = new Set([...text.matchAll(ANY_VITE)].map((m) => m[0]));
    for (const name of declared) {
      if (!present.has(name)) {
        problems.push(`missing ${name} in ${docFile}`);
      }
    }
    for (const name of [...present].sort()) {
      if (isSecretName(name)) {
        problems.push(`secret-bearing VITE_ variable in ${docFile}: ${name}`);
      }
    }
  }

  const claudeText = readText(root, "CLAUDE.md");
  if (claudeText !== null) {
    const claudeVites = [...new Set([...claudeText.matchAll(ANY_VITE)].map((m) => m[0]))].sort();
    for (const name of claudeVites) {
      if (isSecretName(name)) {
        problems.push(`secret-bearing VITE_ variable in CLAUDE.md: ${name}`);
      }
    }
  }

  // Ensure no VITE_* variable is placed under a server-only variables table.
  for (const docFile of ["README.md", "docs/ports.md"]) {
    const text = readText(root, docFile);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    let inServerOnly = false;
    let sawTable = false;
    for (const line of lines) {
      if (/^#{1,4}\s+/.test(line)) {
        inServerOnly = /server-only/i.test(line);
        sawTable = false;
        continue;
      }
      if (/^server-only variables/i.test(line.trim())) {
        inServerOnly = true;
        sawTable = false;
        continue;
      }
      if (!inServerOnly) continue;
      if (line.trim().startsWith("|")) {
        sawTable = true;
        const rowVar = line.match(/^\|\s*`?(VITE_[A-Z0-9_]+)`?\s*\|/);
        if (rowVar) {
          problems.push(
            `misclassified client variable in server-only section of ${docFile}: ${rowVar[1]}`
          );
        }
      } else if (sawTable && line.trim() === "") {
        inServerOnly = false;
        sawTable = false;
      }
    }
  }

  return declared;
}

function checkDockerExamples(root, problems) {
  const dockerfile = readText(root, DOCKERFILE);
  const dockerArgs = new Set();
  if (dockerfile !== null) {
    for (const match of dockerfile.matchAll(/^\s*ARG\s+(VITE_[A-Z0-9_]+)/gm)) {
      dockerArgs.add(match[1]);
    }
  }

  for (const docFile of ["README.md", "docs/ports.md"]) {
    const text = readText(root, docFile);
    if (text === null) continue;
    for (const block of extractCodeBlocks(text)) {
      const logicalLines = block
        .replace(/\\\r?\n/g, " ")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith("#"));

      for (const cmd of logicalLines) {
        if (/\bdocker\s+run\b/.test(cmd)) {
          if (/(?:-e|--env)(?:=|\s+)['"]?VITE_[A-Z0-9_]+/.test(cmd)) {
            problems.push(
              `invalid docker run -e VITE_* example in ${docFile}: ${cmd}`
            );
          }
          if (/\s--env-file(?:\s|=)/.test(cmd)) {
            problems.push(
              `invalid docker run --env-file example in ${docFile}: ${cmd}`
            );
          }
        }
        if (dockerfile !== null && /\bdocker\s+build\b/.test(cmd)) {
          for (const match of cmd.matchAll(/--build-arg(?:\s+|=)(VITE_[A-Z0-9_]+)/g)) {
            const arg = match[1];
            if (!dockerArgs.has(arg)) {
              problems.push(
                `docker build --build-arg ${arg} in ${docFile} is not declared in ${DOCKERFILE}`
              );
            }
          }
        }
      }
    }
  }

  return [...dockerArgs].sort();
}

function checkRoutesParity(root, problems) {
  const appText = readText(root, APP_ROUTER_FILE);
  const readme = readText(root, "README.md");
  if (appText === null) {
    problems.push(`missing ${APP_ROUTER_FILE}`);
    return { codeRoutes: [], docRoutes: [] };
  }

  const codeRoutes = [
    ...new Set(
      [...appText.matchAll(/<Route\b[^>]*\bpath="([^"]+)"/g)]
        .map((m) => m[1])
        .filter((route) => route !== "*")
    ),
  ].sort();

  const docRoutes = [];
  if (readme !== null) {
    const routesSection = extractSection(readme, "Routes");
    if (routesSection === null) {
      problems.push("README.md is missing a '## Routes' section");
    } else {
      const seen = new Set();
      for (const match of routesSection.matchAll(/^\|\s*`(\/[^`\s]*)`\s*\|/gm)) {
        seen.add(match[1]);
      }
      docRoutes.push(...[...seen].sort());

      for (const route of codeRoutes) {
        if (!seen.has(route)) {
          problems.push(`route defined in ${APP_ROUTER_FILE} but missing from README.md: ${route}`);
        }
      }
      const codeSet = new Set(codeRoutes);
      for (const route of docRoutes) {
        if (!codeSet.has(route)) {
          problems.push(`route documented in README.md but not in ${APP_ROUTER_FILE}: ${route}`);
        }
      }
    }
  }

  return { codeRoutes, docRoutes };
}

function checkSrcDirectoryParity(root, problems) {
  const srcPath = join(root, "src");
  if (!existsSync(srcPath)) {
    problems.push("missing src/ directory");
    return { actualDirs: [], documentedDirs: [] };
  }

  const actualDirs = readdirSync(srcPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();

  const documentedDirs = [];
  const readme = readText(root, "README.md");
  if (readme !== null) {
    const structureSection = extractSection(readme, "Project Structure");
    if (structureSection === null) {
      problems.push("README.md is missing a '## Project Structure' section");
    } else {
      const seen = new Set();
      for (const block of extractCodeBlocks(structureSection)) {
        for (const match of block.matchAll(/^[├└]──\s+([a-zA-Z0-9_.-]+)\//gm)) {
          seen.add(match[1]);
        }
      }
      documentedDirs.push(...[...seen].sort());

      for (const dir of actualDirs) {
        if (!seen.has(dir)) {
          problems.push(`src/${dir}/ exists on disk but is missing from README.md Project Structure`);
        }
      }
      const actualSet = new Set(actualDirs);
      for (const dir of documentedDirs) {
        if (!actualSet.has(dir)) {
          problems.push(`src/${dir}/ is listed in README.md Project Structure but does not exist`);
        }
      }
    }
  }

  return { actualDirs, documentedDirs };
}

function checkLinksAndReferences(root, problems) {
  for (const docFile of LINK_DOC_FILES) {
    const text = readText(root, docFile);
    if (text === null) {
      if (docFile !== "CLAUDE.md") {
        problems.push(`missing documentation file: ${docFile}`);
      }
      continue;
    }

    const stripped = stripCode(text);
    const baseDir = dirname(join(root, docFile));

    const targets = [];
    for (const match of stripped.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      targets.push(match[1]);
    }
    for (const match of stripped.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi)) {
      targets.push(match[1]);
    }

    for (const rawTarget of targets) {
      if (
        rawTarget.startsWith("http://") ||
        rawTarget.startsWith("https://") ||
        rawTarget.startsWith("mailto:") ||
        rawTarget.startsWith("#")
      ) {
        if (
          docFile === "README.md" &&
          /github\.com\/astraive\/loza\/actions\/workflows\/lozana-ci\.yml/i.test(rawTarget)
        ) {
          problems.push(
            `stale CI badge URL in README.md targets astraive/loza instead of Astraive/lozana: ${rawTarget}`
          );
        }
        continue;
      }

      const cleanTarget = rawTarget.split("#")[0].split("?")[0];
      if (!cleanTarget) continue;
      const resolved = resolve(baseDir, cleanTarget);
      if (!existsSync(resolved)) {
        problems.push(`broken relative link in ${docFile}: ${rawTarget}`);
      }
    }

    if (docFile === "CLAUDE.md") {
      for (const match of stripped.matchAll(/^@([^\s]+)/gm)) {
        const includeTarget = match[1];
        const resolved = resolve(root, includeTarget);
        if (!existsSync(resolved)) {
          problems.push(`broken include in CLAUDE.md: @${includeTarget}`);
        }
      }
    }
  }
}

export function checkDocs(root = DEFAULT_ROOT) {
  const problems = [];
  const devPort = checkDevPort(root, problems);
  const declaredEnvVars = checkPerFileEnvVars(root, problems);
  const dockerBuildArgs = checkDockerExamples(root, problems);
  const { codeRoutes, docRoutes } = checkRoutesParity(root, problems);
  const { actualDirs, documentedDirs } = checkSrcDirectoryParity(root, problems);
  checkLinksAndReferences(root, problems);

  return {
    devPort,
    declaredEnvVars,
    dockerBuildArgs,
    codeRoutes,
    docRoutes,
    actualDirs,
    documentedDirs,
    problems,
  };
}

export function formatReport(result) {
  const lines = [
    `Dev port:         ${result.devPort ?? "(unknown)"}`,
    `Declared VITE_*:  ${result.declaredEnvVars.join(", ") || "(none)"}`,
    `Docker build arg: ${result.dockerBuildArgs.join(", ") || "(none)"}`,
    `Routes:           ${result.codeRoutes.join(", ") || "(none)"}`,
    `src/ dirs:        ${result.actualDirs.join(", ") || "(none)"}`,
  ];
  if (result.problems.length === 0) {
    lines.push("Documentation consistency check passed.");
  } else {
    lines.push(`Documentation consistency check failed (${result.problems.length} problem(s)):`);
    for (const problem of result.problems) lines.push(`  - ${problem}`);
  }
  return lines.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const rootArg = args.find((arg) => arg !== "--json");
  const root = rootArg ? resolve(rootArg) : DEFAULT_ROOT;
  const result = checkDocs(root);

  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  process.stdout.write(`${formatReport(result)}\n`);
  if (result.problems.length > 0) process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) main();
