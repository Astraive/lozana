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

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_QUERY_VISIBILITY_TIMEOUT_MS = 10_000;
export const DEFAULT_QUERY_POLL_INTERVAL_MS = 100;

function parsePositiveMs(raw, fallback) {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function buildHeaders(envName, apiKey, extra = {}) {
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

function defaultSleep(ms) {
  return new Promise((resolveTimer) => setTimeout(resolveTimer, ms));
}

export async function waitForIngestedEvent({
  queryUrl,
  eventId,
  headers,
  timeoutMs = DEFAULT_QUERY_VISIBILITY_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_QUERY_POLL_INTERVAL_MS,
  fetchImpl = fetch,
  sleep = defaultSleep,
  now = () => Date.now(),
}) {
  const startedAt = now();
  let attempts = 0;
  let lastResponseText = "";

  while (true) {
    attempts += 1;
    const queryRes = await fetchImpl(queryUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        query: "from events | where event_id = $id | take 10",
        parameters: {
          id: { type: "string", value: eventId },
        },
        limit: 10,
      }),
    });
    const queryText = await queryRes.text();
    lastResponseText = queryText;

    // Retain immediate failures for HTTP errors
    assert(queryRes.ok, `POST ${queryUrl} returned ${queryRes.status}: ${queryText}`);

    // Retain immediate failures for invalid JSON or response shape errors
    let queryBody;
    try {
      queryBody = JSON.parse(queryText);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Lozana live smoke check failed: invalid JSON from POST ${queryUrl}: ${detail} (${queryText})`
      );
    }
    assert(
      queryBody !== null && typeof queryBody === "object" && !Array.isArray(queryBody),
      `query response must be a JSON object, got ${queryText}`
    );
    assert(Array.isArray(queryBody.columns), "query response must include columns array");
    assert(Array.isArray(queryBody.rows), "query response must include rows array");
    assert(typeof queryBody.row_count === "number", "query response must include numeric row_count");
    assert(
      queryBody.row_count === queryBody.rows.length,
      `query response row_count (${queryBody.row_count}) did not match rows.length (${queryBody.rows.length}): ${queryText}`
    );

    if (queryBody.row_count > 0 || queryBody.rows.length > 0) {
      assert(
        queryBody.row_count === 1 && queryBody.rows.length === 1,
        `expected 1 row, got ${queryText}`
      );
      assert(
        queryBody.rows[0]?.event_id === eventId,
        `expected returned row event_id=${eventId}, got ${JSON.stringify(queryBody.rows[0])}`
      );
      return {
        queryBody,
        attempts,
        elapsedMs: Math.max(0, now() - startedAt),
      };
    }

    const elapsedMs = Math.max(0, now() - startedAt);
    const remainingMs = timeoutMs - elapsedMs;
    if (remainingMs <= 0) {
      throw new Error(
        `Lozana live smoke check failed: timed out after ${elapsedMs}ms (${attempts} attempt(s), timeout=${timeoutMs}ms) waiting for ingested event_id=${eventId} to become query-visible (last response: ${lastResponseText})`
      );
    }

    await sleep(Math.min(pollIntervalMs, remainingMs));
  }
}

export async function runLiveSmoke(options = {}) {
  const baseUrl = (
    options.baseUrl ??
    process.env.LOZA_LIVE_COLLECTOR_URL ??
    "http://127.0.0.1:9308"
  ).replace(/\/+$/, "");
  const collector = options.collector ?? process.env.LOZA_LIVE_COLLECTOR ?? "demo";
  const envName = options.envName ?? process.env.LOZA_LIVE_ENV ?? "default";
  const apiKey = options.apiKey ?? process.env.LOZA_LIVE_API_KEY ?? "";
  const timeoutMs =
    options.timeoutMs ??
    parsePositiveMs(process.env.LOZA_LIVE_SMOKE_TIMEOUT_MS, DEFAULT_QUERY_VISIBILITY_TIMEOUT_MS);
  const pollIntervalMs =
    options.pollIntervalMs ??
    parsePositiveMs(
      process.env.LOZA_LIVE_SMOKE_POLL_INTERVAL_MS,
      DEFAULT_QUERY_POLL_INTERVAL_MS
    );
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? console.log;
  const headers = buildHeaders(envName, apiKey);

  // 1. Health check (matches src/lib/api/client.ts checkCollectorHealth)
  const healthRes = await fetchImpl(`${baseUrl}/health`, { method: "GET" });
  assert(healthRes.ok, `GET /health returned ${healthRes.status}`);
  log("✓ GET /health ->", healthRes.status);

  // 2. Seed a smoke event into the collector
  const eventId = options.eventId ?? `lozana-smoke-${now()}`;
  const ingestRes = await fetchImpl(
    `${baseUrl}/collectors/${encodeURIComponent(collector)}/events`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        schema_version: "v1",
        event_version: "v1",
        event_id: eventId,
        timestamp: new Date(now()).toISOString(),
        service: "lozana-live-smoke",
        event: "lozana.smoke_check",
        kind: "event",
        level: "info",
        outcome: "success",
      }),
    }
  );
  assert(
    ingestRes.ok,
    `POST /collectors/${collector}/events returned ${ingestRes.status}: ${await ingestRes.text()}`
  );
  log(`✓ POST /collectors/${collector}/events -> ${ingestRes.status} (${eventId})`);

  // 3. Poll for the ingested event via scoped LQL query (matches src/lib/api/events.ts queryLqlEvents)
  const queryUrl = `${baseUrl}/collectors/${encodeURIComponent(collector)}/lql/query`;
  const { queryBody, attempts, elapsedMs } = await waitForIngestedEvent({
    queryUrl,
    eventId,
    headers,
    timeoutMs,
    pollIntervalMs,
    fetchImpl,
    sleep,
    now,
  });
  log(
    `✓ POST ${queryUrl} (valid query) -> 200 (row_count=${queryBody.row_count}, attempts=${attempts}, waited=${elapsedMs}ms)`
  );

  // 4. Execute an invalid LQL query and verify structured 400 diagnostics (matches LqlQueryError)
  const diagRes = await fetchImpl(queryUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: "from events | where unknown_field_xyz = $id",
      parameters: {
        id: { type: "string", value: eventId },
      },
      limit: 10,
    }),
  });
  const diagText = await diagRes.text();
  assert(
    diagRes.status === 400,
    `expected 400 for invalid LQL query, got ${diagRes.status}: ${diagText}`
  );
  const diagBody = JSON.parse(diagText);
  assert(
    Array.isArray(diagBody.diagnostics) && diagBody.diagnostics.length > 0,
    `expected non-empty diagnostics array, got ${diagText}`
  );
  log(`✓ POST ${queryUrl} (diagnostics) -> 400 (${diagBody.diagnostics.length} diagnostic(s))`);

  log("All Lozana live collector smoke checks passed.");
  return { eventId, attempts, elapsedMs, queryBody, diagBody };
}

const isDirectRun =
  typeof process !== "undefined" &&
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  runLiveSmoke().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
