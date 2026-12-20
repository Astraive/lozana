#!/usr/bin/env node
/**
 * Deterministic live-stack orchestrator for Lozana Playwright E2E tests.
 *
 * Starts a temporary DuckDB-backed loza-collector with ephemeral API keys,
 * waits for /ready, seeds deterministic wide events / traces / errors,
 * starts Lozana in either Vite dev proxy mode ("proxy") or production Nginx
 * static bundle mode ("prod"), runs Playwright, and tears down cleanly.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(HERE, "..");
const MODE = (process.env.LOZANA_E2E_MODE || "proxy").toLowerCase();

if (MODE !== "proxy" && MODE !== "prod") {
  console.error(`[e2e-live-stack] Invalid LOZANA_E2E_MODE=${MODE}. Expected "proxy" or "prod".`);
  process.exit(1);
}

function findExecutable(envVar, candidates) {
  const fromEnv = process.env[envVar];
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  for (const candidate of candidates) {
    if (candidate.includes("/")) {
      if (existsSync(candidate)) return candidate;
    } else {
      const which = spawnSync("which", [candidate], { encoding: "utf8" });
      if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
    }
  }
  return null;
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHttp(url, { timeoutMs = 30_000, expectedStatus = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "timeout";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.status === expectedStatus) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url} (last error: ${lastError})`);
}

function buildSeedEvents() {
  const now = Date.now();
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();
  const traceId = "tr_e2e_checkout_001";

  return [
    {
      event_id: "evt_e2e_001",
      timestamp: iso(-90_000),
      service: "checkout-api",
      environment: "production",
      event: "checkout_started",
      kind: "span",
      level: "info",
      outcome: "success",
      event_state: "completed",
      message: "Checkout request received",
      duration_ms: 145,
      trace_id: traceId,
      span_id: "sp_e2e_root_001",
      request_id: "req_e2e_001",
      method: "POST",
      path: "/api/v1/checkout",
      route: "/api/v1/checkout",
      status_code: 200,
    },
    {
      event_id: "evt_e2e_002",
      timestamp: iso(-88_000),
      service: "inventory-svc",
      environment: "production",
      event: "inventory_reserved",
      kind: "span",
      level: "info",
      outcome: "success",
      event_state: "completed",
      message: "Reserved 2 items for checkout",
      duration_ms: 42,
      trace_id: traceId,
      span_id: "sp_e2e_child_002",
      parent_span_id: "sp_e2e_root_001",
      request_id: "req_e2e_001",
      method: "POST",
      path: "/inventory/reserve",
      route: "/inventory/reserve",
      status_code: 200,
    },
    {
      event_id: "evt_e2e_003",
      timestamp: iso(-85_000),
      service: "payments-svc",
      environment: "production",
      event: "checkout_payment_failed",
      kind: "span",
      level: "error",
      outcome: "failure",
      event_state: "failed",
      message: "Upstream gateway timed out after 3000ms",
      duration_ms: 3012,
      trace_id: traceId,
      span_id: "sp_e2e_child_003",
      parent_span_id: "sp_e2e_root_001",
      request_id: "req_e2e_001",
      method: "POST",
      path: "/payments/charge",
      route: "/payments/charge",
      status_code: 500,
      error_type: "PaymentGatewayTimeout",
      error_message: "Upstream gateway timed out after 3000ms",
      error: {
        type: "PaymentGatewayTimeout",
        message: "Upstream gateway timed out after 3000ms",
        stack: "Error: PaymentGatewayTimeout\n    at chargeCard (payments.ts:42:11)",
      },
    },
    {
      event_id: "evt_e2e_004",
      timestamp: iso(-45_000),
      service: "auth-svc",
      environment: "production",
      event: "token_verified",
      kind: "event",
      level: "info",
      outcome: "success",
      event_state: "completed",
      message: "Session token verified",
      duration_ms: 11,
      request_id: "req_e2e_002",
      method: "POST",
      path: "/auth/verify",
      route: "/auth/verify",
      status_code: 200,
    },
    {
      event_id: "evt_e2e_005",
      timestamp: iso(-20_000),
      service: "checkout-api",
      environment: "production",
      event: "checkout_completed",
      kind: "event",
      level: "info",
      outcome: "success",
      event_state: "completed",
      message: "Order finalized successfully",
      duration_ms: 198,
      request_id: "req_e2e_003",
      method: "POST",
      path: "/api/v1/checkout",
      route: "/api/v1/checkout",
      status_code: 200,
    },
    {
      event_id: "evt_e2e_006",
      timestamp: iso(-10_000),
      service: "payments-svc",
      environment: "production",
      event: "webhook_signature_invalid",
      kind: "log",
      level: "error",
      outcome: "failure",
      event_state: "failed",
      message: "Invalid webhook HMAC signature",
      duration_ms: 8,
      request_id: "req_e2e_004",
      method: "POST",
      path: "/payments/webhook",
      route: "/payments/webhook",
      status_code: 400,
      error_type: "SignatureMismatchError",
      error_message: "Invalid webhook HMAC signature",
      error: {
        type: "SignatureMismatchError",
        message: "Invalid webhook HMAC signature",
        stack: "Error: SignatureMismatchError\n    at verifyWebhook (webhook.ts:19:7)",
      },
    },
  ];
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function startStaticSpaServer(distDir, port) {
  const securityHeadersConf = readFileSync(join(ROOT, "nginx/security-headers.conf"), "utf8");
  const cspMatch = securityHeadersConf.match(/Content-Security-Policy "([^"]+)"/);
  const cspHeader = cspMatch ? cspMatch[1] : "";

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    let filePath = join(distDir, reqPath === "/" ? "index.html" : reqPath);
    if (!existsSync(filePath) || !filePath.startsWith(distDir)) {
      filePath = join(distDir, "index.html");
    }
    try {
      const content = readFileSync(filePath);
      const ext = extname(filePath);
      if (cspHeader) res.setHeader("Content-Security-Policy", cspHeader);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
      res.writeHead(200);
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  return new Promise((resolveServer, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolveServer(server));
  });
}

function isDockerAvailable() {
  if (process.env.LOZANA_E2E_USE_DOCKER === "0") return false;
  const check = spawnSync("docker", ["info"], { stdio: "ignore" });
  return check.status === 0;
}

async function main() {
  const collectorBin = findExecutable("LOZA_COLLECTOR_BIN", [
    "/tmp/loza-collector",
    resolve(ROOT, "../loza/collector/loza-collector"),
    "/usr/local/bin/loza-collector",
    "loza-collector",
  ]);
  if (!collectorBin) {
    console.error(
      "[e2e-live-stack] Could not find loza-collector binary. Set LOZA_COLLECTOR_BIN or build it in ../loza/collector."
    );
    process.exit(1);
  }

  const lqlBin = findExecutable("LQL_BIN", [
    "/usr/local/bin/lql",
    "/tmp/lql",
    "lql",
  ]);
  if (!lqlBin) {
    console.error(
      "[e2e-live-stack] Could not find lql compiler binary. Set LQL_BIN or install lql v0.5.1."
    );
    process.exit(1);
  }

  const collectorDefaults = findExecutable("LOZA_COLLECTOR_DEFAULTS", [
    resolve(ROOT, "../loza/collector/loza-collector.defaults.yaml"),
    "/app/loza/collector/loza-collector.defaults.yaml",
    join(resolve(collectorBin, ".."), "loza-collector.defaults.yaml"),
  ]);

  const workDir = mkdtempSync(join(tmpdir(), "lozana-e2e-"));
  const collectorPort = Number(process.env.LOZANA_E2E_COLLECTOR_PORT) || (await getFreePort());
  const appPort = Number(process.env.LOZANA_E2E_APP_PORT) || (await getFreePort());
  const collectorUrl = `http://127.0.0.1:${collectorPort}`;
  const appUrl = `http://127.0.0.1:${appPort}`;

  // Ephemeral test credentials generated per run (never committed).
  const serverSecret = randomBytes(32).toString("hex");
  const storageEncryptionKey = randomBytes(32).toString("base64");
  const ingestSecret = randomBytes(24).toString("hex");
  const adminSecret = randomBytes(24).toString("hex");
  const ingestKey = `lz_sec_live_kingest_${ingestSecret}`;
  const adminKey = `lz_sec_live_kadmin_${adminSecret}`;

  const useDockerProd = MODE === "prod" && isDockerAvailable();
  const collectorBindHost = useDockerProd ? "0.0.0.0" : "127.0.0.1";
  const duckDbPath = join(workDir, "loza-e2e.db");
  const collectorConfigPath = join(workDir, "collector-e2e.yaml");
  const collectorConfig = `
collector:
  addr: "${collectorBindHost}:${collectorPort}"
  read_header_timeout: 5s
  shutdown_timeout: 5s
  server:
    http:
      enabled: true
      addr: "${collectorBindHost}:${collectorPort}"
      dev_allow_localhost_origins: true

auth:
  enabled: true
  header: X-API-Key
  server_secret: \${COLLECTOR_AUTH_SERVER_SECRET}
  default_collector: default
  collectors:
    - slug: default
  keys:
    - name: collector-ingest
      key_id: kingest
      secret_env: COLLECTOR_INGEST_KEY_SECRET
      kind: sec
      mode: private
      roles:
        - collector_ingest_server
    - name: collector-admin
      key_id: kadmin
      secret_env: COLLECTOR_ADMIN_KEY_SECRET
      kind: sec
      mode: private
      roles:
        - project_admin

identity:
  mode: payload
  allow_payload_identity: true
  allowed_origins:
    - "${appUrl}"
    - "http://localhost:${appPort}"

rate_limit:
  enabled: false

storage:
  primary: duckdb

duckdb:
  path: "${duckDbPath}"
  driver: duckdb
  table: events
  raw_column: raw
  store_raw: true
  schema:
    collector: collector
    event_id: event_id
    timestamp: timestamp
    event: event
    level: level
    status_code: status_code
    outcome: outcome
    service: service
    trace_id: trace_id
    span_id: span_id
    parent_span_id: parent_span_id
    request_id: request_id
    duration_ms: duration_ms
    method: method
    path: path
    route: route
    message: message
    kind: kind
    event_state: event_state
    environment: environment
    error_type: error.type
    error_code: error.code
    error_message: error.message
    error_stack: error.stack
    incident_id: incident_id
  column_types:
    status_code: INTEGER
    duration_ms: DOUBLE
    timestamp: TIMESTAMP

lql:
  enabled: true
  binary: "${lqlBin}"
  expected_protocol_version: 1
  expected_compiler_version: 0.5.1
  expected_language_version: 0.1
  startup_timeout: 5s
  compile_timeout: 5s
  max_concurrent_requests: 1

reliability:
  mode: direct

logging:
  level: warn
  format: json
`.trimStart();

  writeFileSync(collectorConfigPath, collectorConfig, "utf8");

  const children = [];
  let staticServer = null;
  let dockerContainerName = null;

  const cleanup = () => {
    for (const child of children) {
      if (child && !child.killed) {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    }
    if (staticServer) {
      try {
        staticServer.close();
      } catch {
        // ignore
      }
      staticServer = null;
    }
    if (dockerContainerName) {
      spawnSync("docker", ["rm", "-f", dockerContainerName], { stdio: "ignore" });
      dockerContainerName = null;
    }
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  try {
    console.log(`[e2e-live-stack] Mode=${MODE} collector=${collectorUrl} app=${appUrl}`);
    console.log(`[e2e-live-stack] Starting loza-collector (${collectorBin}) with DuckDB at ${duckDbPath}`);

    const collectorProc = spawn(collectorBin, ["run", "-c", collectorConfigPath], {
      cwd: workDir,
      env: {
        ...process.env,
        ...(collectorDefaults ? { LOZA_COLLECTOR_DEFAULTS: collectorDefaults } : {}),
        COLLECTOR_AUTH_SERVER_SECRET: serverSecret,
        LOZA_STORAGE_ENCRYPTION_KEY: storageEncryptionKey,
        COLLECTOR_INGEST_KEY_SECRET: ingestSecret,
        COLLECTOR_ADMIN_KEY_SECRET: adminSecret,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(collectorProc);

    let collectorLogs = "";
    collectorProc.stdout.on("data", (d) => {
      collectorLogs += d.toString();
    });
    collectorProc.stderr.on("data", (d) => {
      collectorLogs += d.toString();
    });

    try {
      await waitForHttp(`${collectorUrl}/ready`, { timeoutMs: 20_000 });
    } catch (err) {
      throw new Error(`${err instanceof Error ? err.message : err}\nCollector logs:\n${collectorLogs}`);
    }
    console.log(`[e2e-live-stack] Collector ready at ${collectorUrl}/ready`);

    // Seed deterministic events using the ingest API key.
    const seedEvents = buildSeedEvents().map((e) => ({ collector: "default", ...e }));
    const ndjsonBody = seedEvents.map((e) => JSON.stringify(e)).join("\n") + "\n";
    const ingestRes = await fetch(`${collectorUrl}/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ingestKey}`,
        "Content-Type": "application/x-ndjson",
        "X-Loza-Env": "production",
      },
      body: ndjsonBody,
    });
    if (!ingestRes.ok) {
      const text = await ingestRes.text();
      throw new Error(`Failed to seed events: HTTP ${ingestRes.status} ${text}\nCollector logs:\n${collectorLogs}`);
    }
    console.log(`[e2e-live-stack] Seeded ${seedEvents.length} deterministic events`);

    // Start Lozana frontend in proxy or prod mode.
    let uiCollectorUrl = collectorUrl;
    let uiWsUrl = `ws://127.0.0.1:${collectorPort}/ws/tail`;
    if (MODE === "proxy") {
      uiCollectorUrl = appUrl;
      uiWsUrl = `ws://127.0.0.1:${appPort}/ws/tail`;
      const viteProc = spawn(
        "bun",
        ["run", "dev", "--", "--host", "127.0.0.1", "--port", String(appPort), "--strictPort"],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            VITE_LOZANA_API_URL: collectorUrl,
            VITE_LOZANA_WS_URL: `ws://127.0.0.1:${collectorPort}/ws/tail`,
            LOZA_API_KEY: adminKey,
          },
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      children.push(viteProc);
      await waitForHttp(appUrl, { timeoutMs: 30_000 });
      console.log(`[e2e-live-stack] Vite dev proxy server ready at ${appUrl}`);
    } else {
      if (useDockerProd) {
        uiCollectorUrl = `${appUrl}/api/collector`;
        uiWsUrl = `ws://127.0.0.1:${appPort}/api/collector/ws/tail`;
        const imageTag = `lozana-e2e-nginx:${appPort}`;
        dockerContainerName = `lozana-e2e-nginx-${appPort}`;
        console.log(`[e2e-live-stack] Building production Nginx Docker image (${imageTag})...`);
        const buildRes = spawnSync("docker", ["build", "-t", imageTag, ROOT], {
          stdio: "inherit",
        });
        if (buildRes.status !== 0) {
          throw new Error(`Docker build for lozana production Nginx bundle failed (exit ${buildRes.status})`);
        }
        const runRes = spawnSync(
          "docker",
          [
            "run",
            "-d",
            "--rm",
            "--name",
            dockerContainerName,
            "--add-host=host.docker.internal:host-gateway",
            "-e",
            `LOZA_COLLECTOR_UPSTREAM=http://host.docker.internal:${collectorPort}`,
            "-p",
            `127.0.0.1:${appPort}:8080`,
            imageTag,
          ],
          { encoding: "utf8" }
        );
        if (runRes.status !== 0) {
          throw new Error(`Docker run failed: ${runRes.stderr}`);
        }
        await waitForHttp(appUrl, { timeoutMs: 30_000 });
        console.log(`[e2e-live-stack] Production Nginx container ready at ${appUrl}`);
      } else {
        console.log("[e2e-live-stack] Docker unavailable; building dist/ and serving via local SPA server...");
        const buildRes = spawnSync("bun", ["run", "build"], {
          cwd: ROOT,
          env: {
            ...process.env,
            VITE_LOZANA_API_URL: collectorUrl,
            VITE_LOZANA_WS_URL: `ws://127.0.0.1:${collectorPort}/ws/tail`,
          },
          stdio: "inherit",
        });
        if (buildRes.status !== 0) {
          throw new Error(`bun run build failed (exit ${buildRes.status})`);
        }
        staticServer = await startStaticSpaServer(join(ROOT, "dist"), appPort);
        console.log(`[e2e-live-stack] Local production SPA server ready at ${appUrl}`);
      }
    }

    // Resolve Chromium executable for sandbox environments where Playwright's
    // bundled revision differs from pre-installed Chrome.
    let chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    if (!chromiumPath && !process.env.CI && existsSync("/usr/bin/google-chrome")) {
      chromiumPath = "/usr/bin/google-chrome";
    }

    const extraArgs = process.argv.slice(2);
    const pwRes = spawnSync("npx", ["playwright", "test", ...extraArgs], {
      cwd: ROOT,
      env: {
        ...process.env,
        LOZANA_E2E_MODE: MODE,
        LOZANA_E2E_BASE_URL: appUrl,
        LOZANA_E2E_COLLECTOR_URL: collectorUrl,
        LOZANA_E2E_UI_COLLECTOR_URL: uiCollectorUrl,
        LOZANA_E2E_WS_URL: uiWsUrl,
        LOZANA_E2E_ADMIN_KEY: adminKey,
        LOZANA_E2E_INGEST_KEY: ingestKey,
        LOZANA_E2E_SEED_COUNT: String(seedEvents.length),
        ...(chromiumPath ? { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: chromiumPath } : {}),
      },
      stdio: "inherit",
    });

    if (pwRes.status !== 0) {
      if (collectorLogs.trim()) {
        console.error("[e2e-live-stack] Collector logs:\n" + collectorLogs.slice(-4000));
      }
      process.exitCode = pwRes.status ?? 1;
    }
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error("[e2e-live-stack] Fatal error:", err);
  process.exit(1);
});
