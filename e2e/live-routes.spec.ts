import { test, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const MODE = process.env.LOZANA_E2E_MODE || "proxy";
const BASE_URL = process.env.LOZANA_E2E_BASE_URL || "http://127.0.0.1:13000";
const COLLECTOR_URL = process.env.LOZANA_E2E_COLLECTOR_URL || "http://127.0.0.1:19308";
const COLLECTOR_WS_URL = COLLECTOR_URL.replace(/^http/, "ws") + "/ws/tail";
const UI_COLLECTOR_URL = process.env.LOZANA_E2E_UI_COLLECTOR_URL || COLLECTOR_URL;
const WS_URL = process.env.LOZANA_E2E_WS_URL || COLLECTOR_WS_URL;
const ADMIN_KEY = process.env.LOZANA_E2E_ADMIN_KEY || "";
const INGEST_KEY = process.env.LOZANA_E2E_INGEST_KEY || "";
const SEED_COUNT = Number(process.env.LOZANA_E2E_SEED_COUNT || "6");
const CORTEX_URL = process.env.LOZANA_E2E_CORTEX_URL || "";
const SCREENSHOT_DIR = process.env.LOZANA_E2E_SCREENSHOT_DIR || "";

const API_PATH_PREFIXES = [
  "/status",
  "/lql/query",
  "/lql/check",
  "/query",
  "/database/",
  "/sinks",
  "/schema",
  "/error-groups",
  "/version",
  "/ready",
  "/health",
  "/collectors/",
];

function isApiPath(pathname: string): boolean {
  const normalized = pathname.startsWith("/api/collector/")
    ? pathname.slice("/api/collector".length)
    : pathname;
  return API_PATH_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(prefix));
}

interface GuardReport {
  pageErrors: string[];
  consoleErrors: string[];
  badResponses: string[];
  htmlApiResponses: string[];
}

function attachStrictGuards(
  page: Page,
  options: { allowCortexFailures?: boolean } = {}
): GuardReport {
  const report: GuardReport = {
    pageErrors: [],
    consoleErrors: [],
    badResponses: [],
    htmlApiResponses: [],
  };

  page.on("pageerror", (err) => {
    report.pageErrors.push(err.message || String(err));
  });

  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // When Cortex (:9312 or /api/cortex) is intentionally absent on /services or /alerts, ignore its
    // expected connection-refused / 502 network error.
    if (
      options.allowCortexFailures &&
      (text.includes("9312") ||
        text.includes("/api/cortex") ||
        text.includes("Failed to fetch") ||
        text.includes("ERR_CONNECTION_REFUSED") ||
        text.includes("502"))
    ) {
      return;
    }
    // In prod Nginx mode, streaming.ts intentionally omits credentials from WS
    // subprotocols and nginx does not bake static API keys, so the browser's
    // unauthenticated /api/collector/ws/tail upgrade receives an expected 401.
    if (
      MODE === "prod" &&
      text.includes("/api/collector/ws/tail") &&
      text.includes("HTTP Authentication failed")
    ) {
      return;
    }
    // getCollectorHealth() optionally queries /dlq and falls back to 0 when DLQ is disabled (HTTP 500).
    if (msg.location().url.endsWith("/dlq") && text.includes("500")) {
      return;
    }
    // ExplorePage optionally queries /lql/check and degrades to "Live check: unavailable" on
    // collectors that do not yet expose POST /lql/check (HTTP 404).
    if (msg.location().url.endsWith("/lql/check") && text.includes("404")) {
      return;
    }
    // In Vite dev proxy mode, React <StrictMode> double-mounts abort the initial
    // AbortSignal-enabled /lql/query fetch mid-compile, briefly triggering
    // loza-collector's lql subprocess restart backoff (HTTP 503) before React Query retries.
    if (MODE === "proxy" && msg.location().url.endsWith("/lql/query") && text.includes("503")) {
      return;
    }
    report.consoleErrors.push(text);
  });

  page.on("response", (res) => {
    const url = new URL(res.url());
    const status = res.status();
    const contentType = (res.headers()["content-type"] || "").toLowerCase();

    if (options.allowCortexFailures && (url.port === "9312" || url.pathname.startsWith("/api/cortex"))) {
      return;
    }

    if ((url.pathname === "/dlq" || url.pathname === "/api/collector/dlq") && status === 500) {
      return;
    }

    if (url.pathname.endsWith("/lql/check") && status === 404 && !contentType.includes("text/html")) {
      return;
    }

    if (MODE === "proxy" && url.pathname === "/lql/query" && status === 503) {
      return;
    }

    if (isApiPath(url.pathname)) {
      if (contentType.includes("text/html")) {
        report.htmlApiResponses.push(`${res.request().method()} ${res.url()} returned ${status} ${contentType}`);
      }
      if (status >= 400) {
        const postData = res.request().postData();
        const suffix = postData ? ` body=${postData.slice(0, 240)}` : "";
        report.badResponses.push(`${res.request().method()} ${res.url()} returned HTTP ${status}${suffix}`);
      }
    } else if (status >= 500) {
      report.badResponses.push(`${res.request().method()} ${res.url()} returned HTTP ${status}`);
    }
  });

  return report;
}

function assertGuardsClean(report: GuardReport, routeLabel: string): void {
  expect(report.pageErrors, `Unhandled page errors on ${routeLabel}`).toEqual([]);
  expect(report.htmlApiResponses, `SPA text/html fallback on API endpoint during ${routeLabel}`).toEqual([]);
  expect(report.badResponses, `Unexpected HTTP 4xx/5xx responses on ${routeLabel}`).toEqual([]);
  expect(report.consoleErrors, `Console errors on ${routeLabel}`).toEqual([]);
}

async function maybeScreenshot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  if (!existsSync(SCREENSHOT_DIR)) mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOT_DIR, `${MODE}-${name}.png`), fullPage: false });
}

test.describe(`Lozana live E2E suite (${MODE} mode)`, () => {
  test.beforeAll(() => {
    expect(ADMIN_KEY, "LOZANA_E2E_ADMIN_KEY must be provided by e2e-live-stack").toBeTruthy();
    expect(INGEST_KEY, "LOZANA_E2E_INGEST_KEY must be provided by e2e-live-stack").toBeTruthy();
  });

  test("verifies live collector contracts: CORS preflight, /status schema, /lql/query rows, /database/connections JSON, and /ws/tail streaming", async ({
    request,
  }) => {
    // 1. CORS OPTIONS preflight must return 204 (never 405) with Allow-Origin & Allow-Headers.
    for (const endpoint of ["/status", "/lql/query"]) {
      const preflight = await request.fetch(`${COLLECTOR_URL}${endpoint}`, {
        method: "OPTIONS",
        headers: {
          Origin: BASE_URL,
          "Access-Control-Request-Method": endpoint === "/status" ? "GET" : "POST",
          "Access-Control-Request-Headers": "Authorization, Content-Type, X-Request-Id",
        },
      });
      expect(preflight.status(), `OPTIONS ${endpoint} should not return 405`).toBe(204);
      expect(preflight.headers()["access-control-allow-origin"]).toBe(BASE_URL);
      expect(preflight.headers()["access-control-allow-headers"] || "").toContain("Authorization");
    }

    // 2. GET /status must return a valid schema with non-zero accepted ingest count.
    const statusRes = await request.get(`${UI_COLLECTOR_URL}/status`, {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` },
    });
    expect(statusRes.status()).toBe(200);
    expect(statusRes.headers()["content-type"] || "").toContain("application/json");
    const statusBody = await statusRes.json();
    expect(typeof statusBody.status).toBe("string");
    expect(typeof statusBody.version).toBe("string");
    expect(typeof statusBody.ingest?.accepted).toBe("number");
    expect(statusBody.ingest.accepted).toBeGreaterThanOrEqual(SEED_COUNT);

    // 3. POST /lql/query with bounded limit (50) must return non-empty JSON rows (not empty 200 or 422).
    const lqlQueries = [
      {
        name: "recent events",
        query: "from events | sort timestamp desc | take 50",
        limit: 50,
      },
      {
        name: "events over time bin",
        query: "from events | where timestamp >= ago(24h) | summarize event_count = count() by bin(timestamp, 5m) | sort bin asc",
        limit: 100,
      },
      {
        name: "top errors by error.type",
        query: 'from events | where level = "error" or level = "fatal" | summarize event_count = count() by error.type | sort event_count desc | take 8',
        limit: 8,
      },
    ];
    for (const q of lqlQueries) {
      const lqlRes = await request.post(`${UI_COLLECTOR_URL}/lql/query`, {
        headers: {
          Authorization: `Bearer ${ADMIN_KEY}`,
          "Content-Type": "application/json",
          "X-Loza-Env": "production",
        },
        data: { query: q.query, parameters: {}, limit: q.limit },
      });
      expect(lqlRes.status(), `POST /lql/query (${q.name}) must return 200`).toBe(200);
      const rawText = await lqlRes.text();
      expect(rawText.trim().length, `POST /lql/query (${q.name}) must not return empty body`).toBeGreaterThan(0);
      const parsed = JSON.parse(rawText);
      expect(Array.isArray(parsed.rows), `POST /lql/query (${q.name}) rows must be an array`).toBe(true);
      expect(parsed.rows.length, `POST /lql/query (${q.name}) must return seeded rows`).toBeGreaterThan(0);
    }

    // 4. GET /database/connections via UI collector endpoint must return JSON, never text/html SPA fallback.
    const dbRes = await request.get(`${UI_COLLECTOR_URL}/database/connections`, {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` },
    });
    expect(dbRes.status()).toBe(200);
    expect(dbRes.headers()["content-type"] || "").toContain("application/json");
    expect(dbRes.headers()["content-type"] || "").not.toContain("text/html");

    // 5. /ws/tail WebSocket contract: unauthenticated rejected (401); single-use ticket connects & streams live events.
    const unauthWsStatus = await new Promise<number>((resolveStatus) => {
      const ws = new WebSocket(COLLECTOR_WS_URL, ["loza.tail.v1"]);
      ws.addEventListener("open", () => {
        ws.close();
        resolveStatus(101);
      });
      ws.addEventListener("error", () => resolveStatus(401));
    });
    expect(unauthWsStatus, "Unauthenticated /ws/tail must be rejected").toBe(401);

    // Mint a short-lived single-use WebSocket ticket (raw API keys in Sec-WebSocket-Protocol are rejected).
    const ticketRes = await request.post(`${COLLECTOR_URL}/ws/ticket`, {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` },
    });
    expect(ticketRes.status(), "POST /ws/ticket must return 200").toBe(200);
    const ticketBody = await ticketRes.json();
    expect(typeof ticketBody.ticket, "POST /ws/ticket must return a ticket string").toBe("string");
    expect(ticketBody.ticket.startsWith("lz_wst_"), "WebSocket ticket must have lz_wst_ prefix").toBe(true);

    const encodedTicket = Buffer.from(ticketBody.ticket, "utf8").toString("base64url");
    const liveEventId = `evt_e2e_ws_live_${Date.now()}`;
    const receivedIds = new Set<string>();

    await new Promise<void>((resolveWs, rejectWs) => {
      const timer = setTimeout(() => {
        ws.close();
        rejectWs(new Error(`Timed out waiting for live event ${liveEventId} over /ws/tail (received ${receivedIds.size} events)`));
      }, 15_000);

      const ws = new WebSocket(COLLECTOR_WS_URL, ["loza.tail.v1", `loza.auth.v1.${encodedTicket}`]);
      ws.addEventListener("open", async () => {
        try {
          const liveEvent = {
            collector: "default",
            event_id: liveEventId,
            timestamp: new Date().toISOString(),
            service: "checkout-api",
            environment: "production",
            event: "ws_tail_live_probe",
            kind: "event",
            level: "info",
            outcome: "success",
            event_state: "completed",
            message: "Live WebSocket tail probe event",
            duration_ms: 15,
          };
          const ingest = await fetch(`${COLLECTOR_URL}/events`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${INGEST_KEY}`,
              "Content-Type": "application/x-ndjson",
              "X-Loza-Env": "production",
            },
            body: JSON.stringify(liveEvent) + "\n",
          });
          if (!ingest.ok) {
            throw new Error(`Live ingest failed: HTTP ${ingest.status}`);
          }
        } catch (err) {
          clearTimeout(timer);
          ws.close();
          rejectWs(err);
        }
      });

      ws.addEventListener("message", (evt) => {
        try {
          const payload = JSON.parse(String(evt.data));
          if (payload?.event_id) receivedIds.add(payload.event_id);
          if (receivedIds.has(liveEventId)) {
            clearTimeout(timer);
            ws.close();
            resolveWs();
          }
        } catch {
          // ignore non-JSON frames
        }
      });

      ws.addEventListener("error", () => {
        clearTimeout(timer);
        rejectWs(new Error("Authenticated /ws/tail WebSocket connection failed (possible HTTP 401 or origin rejection)"));
      });
    });

    expect(receivedIds.has(liveEventId)).toBe(true);
    expect(receivedIds.size).toBeGreaterThanOrEqual(SEED_COUNT);
  });

  test("authenticates via /settings and verifies all 10 core Lozana routes against the live collector", async ({
    page,
  }) => {
    // ── Route 1: /settings ──────────────────────────────────────────────────
    // Unauthenticated access to / redirects to /settings.
    await page.goto("/");
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("heading", { name: "System Settings" })).toBeVisible();

    const collectorInput = page.getByPlaceholder("http://localhost:9308");
    const wsInput = page.getByPlaceholder("ws://localhost:9308/ws/tail");
    const apiKeyInput = page.getByPlaceholder("lz_secret_••••••••••••");

    await collectorInput.fill(UI_COLLECTOR_URL);
    await wsInput.fill(WS_URL);
    await apiKeyInput.fill(ADMIN_KEY);
    await page.getByRole("button", { name: /^production$/i }).click();

    const statusPingPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/status") && res.status() === 200
    );
    await page.getByRole("button", { name: /Test Collector Ping/i }).click();
    await statusPingPromise;

    await maybeScreenshot(page, "settings");

    // Start strict authenticated guards now that credentials are about to be saved.
    const guards = attachStrictGuards(page, { allowCortexFailures: !CORTEX_URL });

    // ── Route 2: / (Overview) ───────────────────────────────────────────────
    // Saving after a redirect navigates directly to /; attach response listeners before clicking
    // so we don't abort in-flight /lql/query requests with a redundant page.goto("/").
    const statusPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/status") && res.status() === 200
    );
    const overviewLqlPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/lql/query") && res.status() === 200
    );
    const saveButton = page.getByRole("button", { name: /Save & Continue|Save Changes/i });
    await saveButton.click();
    await page.waitForURL(/\/$/, { timeout: 5_000 }).catch(async () => {
      await page.goto("/");
    });
    await expect(page).toHaveURL(/\/$/);
    const [statusResp, overviewLqlResp] = await Promise.all([statusPromise, overviewLqlPromise]);
    const statusJson = await statusResp.json();
    expect(statusJson.ingest?.accepted ?? statusJson.events_ingested).toBeGreaterThanOrEqual(SEED_COUNT);
    const overviewLqlJson = await overviewLqlResp.json();
    expect(Array.isArray(overviewLqlJson.rows)).toBe(true);
    expect(overviewLqlJson.rows.length).toBeGreaterThan(0);

    // Assert real rendered non-zero count and seeded service/error data in DOM.
    await expect(page.getByText("checkout-api").first()).toBeVisible();
    await expect(page.getByText(/PaymentGatewayTimeout|SignatureMismatchError/).first()).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    await maybeScreenshot(page, "overview");
    assertGuardsClean(guards, "/");

    // ── Route 3: /explore ───────────────────────────────────────────────────
    const exploreLqlPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/lql/query") && res.status() === 200
    );
    await page.goto("/explore");
    await expect(page).toHaveURL(/\/explore/);
    const exploreLqlResp = await exploreLqlPromise;
    const exploreJson = await exploreLqlResp.json();
    expect(exploreJson.rows.length).toBeGreaterThanOrEqual(SEED_COUNT);
    await expect(page.getByText(/checkout_completed|checkout_payment_failed/).first()).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    await maybeScreenshot(page, "explore");
    assertGuardsClean(guards, "/explore");

    // ── Route 4: /traces ────────────────────────────────────────────────────
    const tracesLqlPromise = page.waitForResponse((res) => {
      if (!new URL(res.url()).pathname.endsWith("/lql/query") || res.status() !== 200) {
        return false;
      }
      const postData = res.request().postData() ?? "";
      return postData.includes("trace_id");
    });
    await page.goto("/traces");
    await expect(page).toHaveURL(/\/traces/);
    const tracesResp = await tracesLqlPromise;
    const tracesJson = await tracesResp.json();
    expect(tracesJson.rows.length).toBeGreaterThan(0);
    const recentTraceCard = page.getByText(/tr_e2e_checkou/).first();
    await expect(recentTraceCard).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    assertGuardsClean(guards, "/traces");

    // ── Route 5: /errors ────────────────────────────────────────────────────
    const errorsLqlPromise = page.waitForResponse((res) => {
      if (!new URL(res.url()).pathname.endsWith("/lql/query") || res.status() !== 200) {
        return false;
      }
      const postData = res.request().postData() ?? "";
      return !postData.includes("total_errors") && (postData.includes("error.type") || postData.includes("level"));
    });
    await page.goto("/errors");
    await expect(page).toHaveURL(/\/errors/);
    const errorsResp = await errorsLqlPromise;
    const errorsJson = await errorsResp.json();
    expect(errorsJson.rows.length).toBeGreaterThanOrEqual(2);
    await expect(
      page.getByRole("region", { name: "Error groups" }).getByText(/PaymentGatewayTimeout|SignatureMismatchError|payments-svc/).first()
    ).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    assertGuardsClean(guards, "/errors");

    // ── Route 6: /dashboards ────────────────────────────────────────────────
    const dashboardsLqlPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/lql/query") && res.status() === 200
    );
    await page.goto("/dashboards");
    await expect(page).toHaveURL(/\/dashboards/);
    await dashboardsLqlPromise;
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    assertGuardsClean(guards, "/dashboards");

    // ── Route 7: /queries ───────────────────────────────────────────────────
    await page.goto("/queries");
    await expect(page).toHaveURL(/\/queries/);
    const existingRunBtn = page
      .getByRole("link", { name: /Run/i })
      .or(page.getByRole("button", { name: /Run/i }))
      .first();
    if (!(await existingRunBtn.isVisible())) {
      await page.getByRole("button", { name: /Save Query/i }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Query Name").fill("E2E Recent Events");
      const monacoSurface = dialog.locator(".monaco-editor").first();
      await monacoSurface.waitFor({ state: "visible", timeout: 10_000 });
      await monacoSurface.locator(".view-lines").click();
      await page.keyboard.insertText("from events | sort timestamp desc | take 10");
      await expect(monacoSurface).toContainText("from events | sort timestamp desc | take 10");
      await dialog.getByRole("button", { name: /Save Query/i }).click();
    }
    const runBtn = page
      .getByRole("link", { name: /Run/i })
      .or(page.getByRole("button", { name: /Run/i }))
      .first();
    await expect(runBtn).toBeVisible();
    const queryExecPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/lql/query") && res.status() === 200
    );
    await runBtn.click();
    const queryExecResp = await queryExecPromise;
    const queryExecJson = await queryExecResp.json();
    expect(queryExecJson.rows.length).toBeGreaterThan(0);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    assertGuardsClean(guards, "/queries");

    // ── Route 8: /alerts (restored LQL alerts workbench) ────────────────────
    await page.goto("/alerts");
    await expect(page).toHaveURL(/\/alerts/);
    await expect(page.getByRole("heading", { name: /^Alerts$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Test All/i })).toBeVisible();
    assertGuardsClean(guards, "/alerts");

    // ── Route 9: /collector ─────────────────────────────────────────────────
    const collectorStatusPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname.endsWith("/status") && res.status() === 200
    );
    await page.goto("/collector");
    await expect(page).toHaveURL(/\/collector/);
    await collectorStatusPromise;
    await expect(page.getByRole("heading", { name: /Collector & Live Tail/i })).toBeVisible();

    // Switch to Pipeline & Sinks tab and assert real non-zero /status counts render.
    await page.getByRole("button", { name: /Pipeline & Sinks/i }).click();
    await expect(page.getByText("Events Ingested")).toBeVisible();
    const ingestedCard = page.getByText("Events Ingested").locator("..");
    await expect(ingestedCard).not.toContainText("—");
    await expect(ingestedCard).toContainText(/[1-9]\d*/);
    await maybeScreenshot(page, "collector");
    assertGuardsClean(guards, "/collector");

    // ── Route 10: /services (Cortex-gated) ──────────────────────────────────
    const servicesGuards = attachStrictGuards(page, { allowCortexFailures: !CORTEX_URL });
    await page.goto("/services");
    await expect(page).toHaveURL(/\/services/);
    await expect(page.getByRole("heading", { name: /Services & Topology Map/i })).toBeVisible();
    const rootServiceCombobox = page.getByRole("combobox", { name: "Root service" });
    await rootServiceCombobox.click();
    await rootServiceCombobox.fill("checkout-api");
    await rootServiceCombobox.press("Enter");
    await expect(page).toHaveURL(/\/services\?.*service=checkout-api/);
    if (CORTEX_URL) {
      await expect(page.getByText("checkout-api").first()).toBeVisible();
    } else {
      // Honest disconnected Cortex state when Cortex is absent.
      await expect(page.getByText(/Failed|Unable|error|Cortex|Offline|fetch|unavailable/i).first()).toBeVisible();
    }
    assertGuardsClean(servicesGuards, "/services");
  });
});
