import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../scripts/check-docs.mjs"
);
const repoRoot = resolve(dirname(scriptPath), "..");

const alignedFiles: Record<string, string> = {
  "vite.config.ts": [
    "export default defineConfig(() => ({",
    "  server: {",
    "    port: 3000,",
    "  },",
    "}));",
  ].join("\n"),
  Dockerfile: [
    "FROM oven/bun:alpine AS build",
    "ARG VITE_LOZANA_API_URL=http://localhost:9308",
    "ARG VITE_LOZANA_WS_URL=ws://localhost:9308",
    "ARG VITE_CORTEX_URL=http://localhost:9312",
  ].join("\n"),
  "src/vite-env.d.ts": [
    "interface ImportMetaEnv {",
    "  readonly VITE_LOZANA_API_URL: string;",
    "  readonly VITE_LOZANA_WS_URL: string;",
    "  readonly VITE_CORTEX_URL: string;",
    "  readonly VITE_WS_URL: string;",
    "  readonly VITE_LOZANA_ALLOWED_ORIGINS: string;",
    "}",
  ].join("\n"),
  "src/app/app.tsx": [
    "export default function App() {",
    "  return (",
    "    <Routes>",
    '      <Route path="/settings" element={<SettingsPage />} />',
    '      <Route path="/" element={<OverviewPage />} />',
    '      <Route path="/incidents" element={<IncidentsPage />} />',
    '      <Route path="*" element={<NotFoundPage />} />',
    "    </Routes>",
    "  );",
    "}",
  ].join("\n"),
  "src/pages/overview.tsx": "export default function OverviewPage() { return null; }",
  ".env.example": [
    "VITE_LOZANA_API_URL=http://localhost:9308",
    "VITE_LOZANA_WS_URL=ws://localhost:9308",
    "VITE_CORTEX_URL=http://localhost:9312",
    "VITE_WS_URL=ws://localhost:9308/ws/tail",
    "VITE_LOZANA_ALLOWED_ORIGINS=",
    "LOZA_API_KEY=",
  ].join("\n"),
  "README.md": [
    '<a href="https://github.com/Astraive/lozana/actions/workflows/lozana-ci.yml"><img src="https://github.com/Astraive/lozana/actions/workflows/lozana-ci.yml/badge.svg" alt="Lozana CI"></a>',
    "",
    "## Development",
    "",
    "Open [http://localhost:3000](http://localhost:3000). See [docs/ports.md](docs/ports.md).",
    "",
    "## Configuration",
    "",
    "### Client build-time variables",
    "",
    "| Variable | Description | Default |",
    "|----------|-------------|---------|",
    "| `VITE_LOZANA_API_URL` | Collector API | `http://localhost:9308` |",
    "| `VITE_LOZANA_WS_URL` | Collector WS | `ws://localhost:9308` |",
    "| `VITE_CORTEX_URL` | Cortex API | `http://localhost:9312` |",
    "| `VITE_WS_URL` | Tail WS | `ws://localhost:9308/ws/tail` |",
    "| `VITE_LOZANA_ALLOWED_ORIGINS` | Allowed origins | (empty) |",
    "",
    "### Server-only dev-proxy variables",
    "",
    "| Variable | Description | Default |",
    "|----------|-------------|---------|",
    "| `LOZA_API_KEY` | Dev proxy key | (empty) |",
    "",
    "## Docker",
    "",
    "```bash",
    "docker build -t lozana \\",
    "  --build-arg VITE_LOZANA_API_URL=http://collector:9308 \\",
    "  --build-arg VITE_LOZANA_WS_URL=ws://collector:9308 \\",
    "  --build-arg VITE_CORTEX_URL=http://cortex:9312 \\",
    "  .",
    "docker run -p 8080:8080 lozana",
    "```",
    "",
    "## Routes",
    "",
    "| Path | Description |",
    "|------|-------------|",
    "| `/` | Overview |",
    "| `/incidents` | Incidents |",
    "| `/settings` | Settings |",
    "",
    "## Project Structure",
    "",
    "```",
    "src/",
    "├── app/   # App shell",
    "└── pages/ # Pages",
    "```",
  ].join("\n"),
  "docs/ports.md": [
    "# Lozana Port Map",
    "",
    "| Port | Context | Config |",
    "|------|---------|--------|",
    "| 3000 | Dev server (Vite) | `server.port` in `vite.config.ts` |",
    "",
    "### Client build-time variables",
    "",
    "| Variable | Description | Default |",
    "|----------|-------------|---------|",
    "| `VITE_LOZANA_API_URL` | Collector API | `http://localhost:9308` |",
    "| `VITE_LOZANA_WS_URL` | Collector WS | `ws://localhost:9308` |",
    "| `VITE_CORTEX_URL` | Cortex API | `http://localhost:9312` |",
    "| `VITE_WS_URL` | Tail WS | `ws://localhost:9308/ws/tail` |",
    "| `VITE_LOZANA_ALLOWED_ORIGINS` | Allowed origins | (empty) |",
    "",
    "### Server-only dev-proxy variables",
    "",
    "| Variable | Description | Default |",
    "|----------|-------------|---------|",
    "| `LOZA_API_KEY` | Dev proxy key | (empty) |",
    "",
    "Copy [`.env.example`](../.env.example) to `.env`.",
    "",
    "```bash",
    "docker run -p 8080:8080 ghcr.io/astraive/lozana:latest",
    "```",
  ].join("\n"),
  "CLAUDE.md": [
    "# Lozana",
    "",
    "See [README.md](README.md) and [docs/ports.md](docs/ports.md).",
  ].join("\n"),
};

type DocsCheckResult = {
  devPort: number | null;
  declaredEnvVars: string[];
  dockerBuildArgs: string[];
  codeRoutes: string[];
  docRoutes: string[];
  actualDirs: string[];
  documentedDirs: string[];
  problems: string[];
};

const createdDirs: string[] = [];

function fixture(overrides: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "lozana-docs-check-"));
  createdDirs.push(dir);
  for (const [file, content] of Object.entries({ ...alignedFiles, ...overrides })) {
    const target = join(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

function check(root: string): DocsCheckResult {
  const output = execFileSync(process.execPath, [scriptPath, "--json", root], {
    encoding: "utf8",
  });
  return JSON.parse(output) as DocsCheckResult;
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("documentation consistency check", () => {
  it("accepts this repository's reconciled documentation", () => {
    expect(check(repoRoot).problems).toEqual([]);
  });

  it("accepts an aligned fixture", () => {
    expect(check(fixture()).problems).toEqual([]);
  });

  it("flags a stale dev server port in README.md", () => {
    const root = fixture({
      "README.md": alignedFiles["README.md"].replace(
        "http://localhost:3000",
        "http://localhost:5173"
      ),
    });
    const { problems } = check(root);
    expect(problems.some((p) => p.includes("port 5173"))).toBe(true);
  });

  it("flags a missing dev server port in docs/ports.md", () => {
    const root = fixture({
      "docs/ports.md": alignedFiles["docs/ports.md"].replace("| 3000 |", "| 5173 |"),
    });
    const { problems } = check(root);
    expect(problems.some((p) => p.includes("docs/ports.md does not document dev server port 3000"))).toBe(
      true
    );
  });

  it("flags per-file missing VITE_* variables even when present in other doc files", () => {
    const root = fixture({
      "docs/ports.md": alignedFiles["docs/ports.md"].replace("VITE_WS_URL", "REDACTED_VAR"),
    });
    expect(check(root).problems).toContain("missing VITE_WS_URL in docs/ports.md");
  });

  it("flags a VITE_* variable misclassified in a server-only table", () => {
    const root = fixture({
      "README.md": alignedFiles["README.md"].replace(
        "| `LOZA_API_KEY` | Dev proxy key | (empty) |",
        "| `LOZA_API_KEY` | Dev proxy key | (empty) |\n| `VITE_CORTEX_URL` | Misplaced | `http://localhost:9312` |"
      ),
    });
    expect(check(root).problems).toContain(
      "misclassified client variable in server-only section of README.md: VITE_CORTEX_URL"
    );
  });

  it("flags invalid docker run -e VITE_* and --env-file examples", () => {
    const root = fixture({
      "docs/ports.md": `${alignedFiles["docs/ports.md"]}\n\n\`\`\`bash\ndocker run -p 8080:8080 \\\n  -e VITE_LOZANA_API_URL=http://collector:9308 \\\n  ghcr.io/astraive/lozana:latest\ndocker run -p 8080:8080 --env-file .env ghcr.io/astraive/lozana:latest\n\`\`\`\n`,
    });
    const { problems } = check(root);
    expect(problems.some((p) => p.includes("invalid docker run -e VITE_* example in docs/ports.md"))).toBe(
      true
    );
    expect(problems.some((p) => p.includes("invalid docker run --env-file example in docs/ports.md"))).toBe(
      true
    );
  });

  it("flags docker build --build-arg not declared in Dockerfile", () => {
    const root = fixture({
      "README.md": alignedFiles["README.md"].replace(
        "  --build-arg VITE_CORTEX_URL=http://cortex:9312 \\",
        "  --build-arg VITE_CORTEX_URL=http://cortex:9312 \\\n  --build-arg VITE_WS_URL=ws://collector:9308/ws/tail \\"
      ),
    });
    expect(check(root).problems).toContain(
      "docker build --build-arg VITE_WS_URL in README.md is not declared in Dockerfile"
    );
  });

  it("flags routes in src/app/app.tsx missing from README.md", () => {
    const root = fixture({
      "README.md": alignedFiles["README.md"].replace("| `/incidents` | Incidents |\n", ""),
    });
    expect(check(root).problems).toContain(
      "route defined in src/app/app.tsx but missing from README.md: /incidents"
    );
  });

  it("flags nonexistent src/ directories in README.md Project Structure", () => {
    const root = fixture({
      "README.md": alignedFiles["README.md"].replace(
        "└── pages/ # Pages",
        "├── features/ # Nonexistent\n└── pages/ # Pages"
      ),
    });
    expect(check(root).problems).toContain(
      "src/features/ is listed in README.md Project Structure but does not exist"
    );
  });

  it("flags broken relative links, stale CI badge URLs, and broken CLAUDE.md includes", () => {
    const root = fixture({
      "README.md": `${alignedFiles["README.md"]
        .replace(
          "https://github.com/Astraive/lozana/actions/workflows/lozana-ci.yml",
          "https://github.com/astraive/loza/actions/workflows/lozana-ci.yml"
        )}\n\n[MIT](../LICENSE)\n<img src="../assets/branding/loza.svg" alt="Loza">\n`,
      "CLAUDE.md": "@AGENTS.md\n",
    });
    const { problems } = check(root);
    expect(problems.some((p) => p.includes("stale CI badge URL in README.md"))).toBe(true);
    expect(problems).toContain("broken relative link in README.md: ../LICENSE");
    expect(problems).toContain("broken relative link in README.md: ../assets/branding/loza.svg");
    expect(problems).toContain("broken include in CLAUDE.md: @AGENTS.md");
  });
});
