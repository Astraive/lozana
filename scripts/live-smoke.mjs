#!/usr/bin/env bun
/**
 * Live API smoke test for Lozana against a running loza-collector.
 *
 * Unlike `bun run test:ci` (which uses fast mocked fetch unit tests), this script
 * performs real HTTP requests against a live loza-collector + LQL compiler process
 * to catch contract drift between Lozana's API client and the Collector.
 *
 * Environment variables:
 *   LOZA_LIVE_COLLECTOR_URL  Base URL of the running collector (default: http://127.0.0.1:9308)
 *   LOZA_LIVE_COLLECTOR      Collector slug (default: demo)
 *   LOZA_LIVE_ENV            Environment header X-Loza-Env (default: default)
 *   LOZA_LIVE_API_KEY        Optional Bearer token for authenticated collectors
 */

const baseUrl = (process.env.LOZA_LIVE_COLLECTOR_URL || "http://127.0.0.1:9308").replace(/\/+$/, "");
const collector = process.env.LOZA_LIVE_COLLECTOR || "demo";
const envName = process.env.LOZA_LIVE_ENV || "default";
const apiKey = process.env.LOZA_LIVE_API_KEY || "";

function buildHeaders(extra = {}) {
  const headers = {
    "Content-Type": "application/json",
    "X-Loza-Env": envName,
    ...extra,
  };
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  return headers;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Lozana live smoke check failed: ${message}`);
  }
}

async function main() {
  // 1. Health check (matches src/lib/api/client.ts checkCollectorHealth)
  const healthRes = await fetch(`${baseUrl}/health`, { method: "GET" });
  assert(healthRes.ok, `GET /health returned ${healthRes.status}`);
  console.log("✓ GET /health ->", healthRes.status);

  // 2. Seed a smoke event into the collector
  const eventId = `lozana-smoke-${Date.now()}`;
  const ingestRes = await fetch(`${baseUrl}/collectors/${encodeURIComponent(collector)}/events`, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({
      schema_version: "v1",
      event_version: "v1",
      event_id: eventId,
      timestamp: new Date().toISOString(),
      service: "lozana-live-smoke",
      event: "lozana.smoke_check",
      kind: "event",
      level: "info",
      outcome: "success",
    }),
  });
  assert(
    ingestRes.ok,
    `POST /collectors/${collector}/events returned ${ingestRes.status}: ${await ingestRes.text()}`
  );
  console.log(`✓ POST /collectors/${collector}/events -> ${ingestRes.status} (${eventId})`);

  // 3. Execute a valid scoped LQL query (matches src/lib/api/events.ts queryLqlEvents)
  const queryUrl = `${baseUrl}/collectors/${encodeURIComponent(collector)}/lql/query`;
  const queryRes = await fetch(queryUrl, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({
      query: "from events | where event_id = $id | take 10",
      parameters: {
        id: { type: "string", value: eventId },
      },
      limit: 10,
    }),
  });
  const queryText = await queryRes.text();
  assert(queryRes.ok, `POST ${queryUrl} returned ${queryRes.status}: ${queryText}`);
  const queryBody = JSON.parse(queryText);
  assert(Array.isArray(queryBody.columns), "query response must include columns array");
  assert(Array.isArray(queryBody.rows), "query response must include rows array");
  assert(queryBody.row_count === 1 && queryBody.rows.length === 1, `expected 1 row, got ${queryText}`);
  assert(
    queryBody.rows[0].event_id === eventId,
    `expected returned row event_id=${eventId}, got ${JSON.stringify(queryBody.rows[0])}`
  );
  console.log(`✓ POST ${queryUrl} (valid query) -> 200 (row_count=${queryBody.row_count})`);

  // 4. Execute an invalid LQL query and verify structured 400 diagnostics (matches LqlQueryError)
  const diagRes = await fetch(queryUrl, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({
      query: "from events | where unknown_field_xyz = $id",
      parameters: {
        id: { type: "string", value: eventId },
      },
      limit: 10,
    }),
  });
  const diagText = await diagRes.text();
  assert(diagRes.status === 400, `expected 400 for invalid LQL query, got ${diagRes.status}: ${diagText}`);
  const diagBody = JSON.parse(diagText);
  assert(
    Array.isArray(diagBody.diagnostics) && diagBody.diagnostics.length > 0,
    `expected non-empty diagnostics array, got ${diagText}`
  );
  console.log(`✓ POST ${queryUrl} (diagnostics) -> 400 (${diagBody.diagnostics.length} diagnostic(s))`);

  console.log("All Lozana live collector smoke checks passed.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
