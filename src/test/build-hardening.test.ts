import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Tests execute from the repository root; resolve paths relative to this file
// so they also work when invoked from another directory.
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf8");

describe("Docker and CI hardening", () => {
  it("keeps secrets and build artifacts out of the Docker context", () => {
    const dockerignore = read(".dockerignore");
    for (const entry of [".git", ".env*", "node_modules", "dist", "docs"]) {
      expect(dockerignore, `missing .dockerignore entry: ${entry}`).toContain(
        entry
      );
    }
  });

  it("pins both base images by digest", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toMatch(
      /FROM oven\/bun:alpine@sha256:[0-9a-f]{64}\s+AS build/
    );
    expect(dockerfile).toMatch(/FROM nginx:alpine@sha256:[0-9a-f]{64}/);
  });

  it("ships hardening headers with a valid, restrictive CSP", () => {
    const headers = read("nginx/security-headers.conf");
    const cspLine = headers
      .split("\n")
      .find((line) => line.includes("Content-Security-Policy"));
    expect(cspLine).toBeDefined();

    const csp = cspLine!.match(/"([^"]+)"/)?.[1] ?? "";
    const directives = new Map(
      csp
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...values] = part.split(/\s+/);
          return [name, values] as const;
        })
    );

    for (const name of [
      "default-src",
      "script-src",
      "style-src",
      "img-src",
      "font-src",
      "connect-src",
      "worker-src",
      "frame-ancestors",
      "base-uri",
      "form-action",
      "object-src",
    ]) {
      expect(directives.has(name), `CSP is missing ${name}`).toBe(true);
    }
    expect(directives.get("default-src")).toContain("'self'");
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toContain("'none'");
    expect(directives.get("object-src")).toContain("'none'");

    for (const header of [
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Strict-Transport-Security",
    ]) {
      expect(headers, `missing header: ${header}`).toContain(header);
    }

    // The /assets location sets its own add_header, so nginx drops inherited
    // headers there — the shared headers must be re-included explicitly.
    const nginxConf = read("nginx/default.conf.template");
    expect(nginxConf).toContain("include /etc/nginx/security-headers.conf;");
    const assetsBlock =
      nginxConf.match(/location \/assets\s*\{[\s\S]*?\}/)?.[0] ?? "";
    expect(assetsBlock).toContain("add_header Cache-Control");
    expect(assetsBlock).toContain("include /etc/nginx/security-headers.conf;");
  });

  it("renders same-origin Collector and Cortex reverse proxy routes with WebSocket support", () => {
    expect(existsSync(path.join(root, "nginx/default.conf"))).toBe(false);
    const nginxTemplate = read("nginx/default.conf.template");

    expect(nginxTemplate).toMatch(/map \$http_upgrade \$connection_upgrade\s*\{/);
    expect(nginxTemplate).toMatch(
      /map "\$http_host\|\$http_origin" \$collector_proxy_origin\s*\{/
    );

    const collectorBlock =
      nginxTemplate.match(
        /location \/api\/collector\/\s*\{(?:\$\{[^}]+\}|[^}])*\}/
      )?.[0] ?? "";
    expect(collectorBlock).toContain("proxy_pass ${LOZA_COLLECTOR_UPSTREAM}/;");
    expect(collectorBlock).toContain("proxy_http_version 1.1;");
    expect(collectorBlock).toContain("proxy_set_header Origin $collector_proxy_origin;");
    expect(collectorBlock).toContain("proxy_set_header Upgrade $http_upgrade;");
    expect(collectorBlock).toContain("proxy_set_header Connection $connection_upgrade;");
    for (const header of [
      "Authorization $http_authorization",
      "X-Request-Id $http_x_request_id",
      "X-Loza-Env $http_x_loza_env",
      "X-Loza-Collector $http_x_loza_collector",
    ]) {
      expect(collectorBlock, `missing collector proxy header: ${header}`).toContain(
        `proxy_set_header ${header};`
      );
    }
    expect(collectorBlock).toContain("proxy_buffering off;");

    const cortexBlock =
      nginxTemplate.match(
        /location \/api\/cortex\/\s*\{(?:\$\{[^}]+\}|[^}])*\}/
      )?.[0] ?? "";
    expect(cortexBlock).toContain("proxy_pass ${LOZA_CORTEX_UPSTREAM}/;");
    expect(cortexBlock).toContain("proxy_http_version 1.1;");
    expect(cortexBlock).toContain("proxy_set_header Upgrade $http_upgrade;");
    expect(cortexBlock).toContain("proxy_set_header Connection $connection_upgrade;");
    expect(cortexBlock).not.toContain("$http_x_loza_env");
    expect(cortexBlock).not.toContain("$http_x_loza_collector");
    expect(cortexBlock).toContain("proxy_buffering off;");

    // Any location block defining add_header must re-include security-headers.conf.
    const locationBlocks =
      nginxTemplate.match(/location\s+[^{]+\{(?:\$\{[^}]+\}|[^}])*\}/g) ?? [];
    for (const block of locationBlocks) {
      if (block.includes("add_header ")) {
        expect(block).toContain("include /etc/nginx/security-headers.conf;");
      }
    }
  });

  it("configures Dockerfile for same-origin defaults and non-root envsubst rendering", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain("ARG VITE_LOZANA_API_URL=/api/collector");
    expect(dockerfile).toContain("ARG VITE_LOZANA_WS_URL=/api/collector/ws/tail");
    expect(dockerfile).toContain("ARG VITE_CORTEX_URL=/api/cortex");
    expect(dockerfile).toMatch(/ENV LOZA_COLLECTOR_UPSTREAM=http:\/\/.+/);
    expect(dockerfile).toMatch(/ENV LOZA_CORTEX_UPSTREAM=http:\/\/.+/);
    expect(dockerfile).toContain(
      "COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template"
    );
    expect(dockerfile).toMatch(/chown\s+-R\s+lozana:lozana\s+\/etc\/nginx\/conf\.d/);
    expect(dockerfile).toMatch(/^USER lozana$/m);
  });

  it("pins CI actions by SHA and audits dependencies", () => {
    const ci = read(".github/workflows/lozana-ci.yml");
    expect(ci).not.toMatch(/uses: actions\/checkout@v/);
    expect(ci).not.toMatch(/uses: oven-sh\/setup-bun@v/);
    expect(ci).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/);
    expect(ci).toMatch(/uses: oven-sh\/setup-bun@[0-9a-f]{40}/);
    expect(ci).toMatch(/bun audit/);
  });

  it("fails CI when no tests are discovered", () => {
    const pkg = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.test).not.toContain("--passWithNoTests");
    expect(pkg.scripts.test).toContain("vitest");
  });
});
