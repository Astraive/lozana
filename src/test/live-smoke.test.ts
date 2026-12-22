import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

interface LiveSmokeModule {
  waitForIngestedEvent: (options: {
    queryUrl: string;
    eventId: string;
    headers: Record<string, string>;
    timeoutMs?: number;
    pollIntervalMs?: number;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  }) => Promise<{
    queryBody: {
      columns: string[];
      rows: Array<{ event_id?: string }>;
      row_count: number;
    };
    attempts: number;
    elapsedMs: number;
  }>;
  runLiveSmoke: (options?: {
    baseUrl?: string;
    collector?: string;
    envName?: string;
    apiKey?: string;
    eventId?: string;
    timeoutMs?: number;
    pollIntervalMs?: number;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    log?: (...args: unknown[]) => void;
  }) => Promise<{
    eventId: string;
    attempts: number;
    elapsedMs: number;
  }>;
}

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../scripts/live-smoke.mjs",
);

async function loadLiveSmoke(): Promise<LiveSmokeModule> {
  return (await import(pathToFileURL(scriptPath).href)) as LiveSmokeModule;
}

function makeResponse(status: number, body: unknown): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

describe("scripts/live-smoke.mjs", () => {
  it("polls until a delayed ingested event becomes query-visible and asserts exact event_id", async () => {
    const { waitForIngestedEvent } = await loadLiveSmoke();
    let clock = 1_000;
    const sleeps: number[] = [];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        makeResponse(200, { columns: ["event_id"], rows: [], row_count: 0 }),
      )
      .mockResolvedValueOnce(
        makeResponse(200, { columns: ["event_id"], rows: [], row_count: 0 }),
      )
      .mockResolvedValueOnce(
        makeResponse(200, {
          columns: ["event_id"],
          rows: [{ event_id: "evt-delayed-1" }],
          row_count: 1,
        }),
      );

    const result = await waitForIngestedEvent({
      queryUrl: "http://127.0.0.1:9308/collectors/demo/lql/query",
      eventId: "evt-delayed-1",
      headers: { "Content-Type": "application/json", "X-Loza-Env": "default" },
      timeoutMs: 1_000,
      pollIntervalMs: 100,
      fetchImpl: fetchMock,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    expect(result.attempts).toBe(3);
    expect(result.elapsedMs).toBe(200);
    expect(result.queryBody.row_count).toBe(1);
    expect(result.queryBody.rows[0]?.event_id).toBe("evt-delayed-1");
    expect(sleeps).toEqual([100, 100]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("completes runLiveSmoke when collector acknowledges ingestion asynchronously", async () => {
    const { runLiveSmoke } = await loadLiveSmoke();
    let clock = 1_700_000_000_000;
    let queryCalls = 0;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return makeResponse(200, { status: "ok" });
      }
      if (url.endsWith("/events")) {
        return makeResponse(202, { accepted: 1 });
      }
      if (url.endsWith("/lql/query")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
        if (parsed.query?.includes("unknown_field_xyz")) {
          return makeResponse(400, {
            diagnostics: [{ code: "LQL102", message: "unknown field" }],
          });
        }
        queryCalls += 1;
        if (queryCalls < 3) {
          return makeResponse(200, { columns: ["event_id"], rows: [], row_count: 0 });
        }
        return makeResponse(200, {
          columns: ["event_id"],
          rows: [{ event_id: "evt-async-1" }],
          row_count: 1,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await runLiveSmoke({
      baseUrl: "http://127.0.0.1:9308",
      collector: "demo",
      envName: "default",
      eventId: "evt-async-1",
      timeoutMs: 500,
      pollIntervalMs: 50,
      fetchImpl: fetchMock,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      log: () => {},
    });

    expect(result.eventId).toBe("evt-async-1");
    expect(result.attempts).toBe(3);
    expect(result.elapsedMs).toBe(100);
  });

  it("fails with a clear timeout error when the ingested event never becomes query-visible", async () => {
    const { waitForIngestedEvent } = await loadLiveSmoke();
    let clock = 0;
    const sleeps: number[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () =>
      makeResponse(200, { columns: ["event_id"], rows: [], row_count: 0 }),
    );

    await expect(
      waitForIngestedEvent({
        queryUrl: "http://127.0.0.1:9308/collectors/demo/lql/query",
        eventId: "evt-missing-1",
        headers: { "Content-Type": "application/json", "X-Loza-Env": "default" },
        timeoutMs: 250,
        pollIntervalMs: 100,
        fetchImpl: fetchMock,
        now: () => clock,
        sleep: async (ms) => {
          sleeps.push(ms);
          clock += ms;
        },
      }),
    ).rejects.toThrow(
      /timed out after 250ms \(4 attempt\(s\), timeout=250ms\) waiting for ingested event_id=evt-missing-1/,
    );

    expect(sleeps).toEqual([100, 100, 50]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("fails immediately without retrying on HTTP errors", async () => {
    const { waitForIngestedEvent } = await loadLiveSmoke();
    const sleepMock = vi.fn(async () => {});
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeResponse(500, "internal error"));

    await expect(
      waitForIngestedEvent({
        queryUrl: "http://127.0.0.1:9308/collectors/demo/lql/query",
        eventId: "evt-http-err",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 1_000,
        pollIntervalMs: 100,
        fetchImpl: fetchMock,
        sleep: sleepMock,
      }),
    ).rejects.toThrow(/returned 500: internal error/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("fails immediately without retrying on malformed response shapes or mismatched event_id", async () => {
    const { waitForIngestedEvent } = await loadLiveSmoke();
    const sleepMock = vi.fn(async () => {});

    // Missing columns array
    const badShapeFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeResponse(200, { rows: [], row_count: 0 }));
    await expect(
      waitForIngestedEvent({
        queryUrl: "http://127.0.0.1:9308/collectors/demo/lql/query",
        eventId: "evt-shape-err",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 1_000,
        pollIntervalMs: 100,
        fetchImpl: badShapeFetch,
        sleep: sleepMock,
      }),
    ).rejects.toThrow(/columns array/);
    expect(badShapeFetch).toHaveBeenCalledTimes(1);

    // Wrong event_id
    const wrongEventFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeResponse(200, {
        columns: ["event_id"],
        rows: [{ event_id: "evt-other" }],
        row_count: 1,
      }),
    );
    await expect(
      waitForIngestedEvent({
        queryUrl: "http://127.0.0.1:9308/collectors/demo/lql/query",
        eventId: "evt-expected",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 1_000,
        pollIntervalMs: 100,
        fetchImpl: wrongEventFetch,
        sleep: sleepMock,
      }),
    ).rejects.toThrow(/expected returned row event_id=evt-expected/);
    expect(wrongEventFetch).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });
});
