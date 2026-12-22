// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";
import { shouldRetryQuery } from "@/lib/query-client";

let capturedEnterCommand: (() => void) | null = null;

vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (val: string) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) => {
    const calledRef = { current: false };
    return (
      <textarea
        data-testid="mock-monaco"
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
        ref={(el) => {
          if (el && onMount && !calledRef.current) {
            calledRef.current = true;
            const fakeEditor = {
              addCommand: (keybinding: number, handler: () => void) => {
                if (keybinding === (2048 | 3)) {
                  capturedEnterCommand = handler;
                }
              },
              setValue: (next: string) => onChange?.(next),
              getModel: () => null,
            };
            const fakeMonaco = {
              KeyMod: { CtrlCmd: 2048, WinCtrl: 256 },
              KeyCode: { Enter: 3, KeyM: 43 },
              MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
              editor: { setModelMarkers: vi.fn() },
            };
            onMount(fakeEditor, fakeMonaco);
          }
        }}
      />
    );
  },
}));

vi.mock("@/lib/lql/monaco-lql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lql/monaco-lql")>();
  return {
    ...actual,
    registerLqlLanguage: vi.fn(),
  };
});

vi.mock("@/lib/lql/completion-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lql/completion-provider")>();
  return {
    ...actual,
    registerLqlCompletionProvider: vi.fn(),
  };
});

import ExplorePage from "@/pages/explore";

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetryQuery,
        retryDelay: 0,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function renderExplore(initialPath = "/explore") {
  const client = createTestQueryClient();
  const rendered = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { client, ...rendered };
}

function jsonResponse(payload: unknown, status = 200): Response {
  const text = JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => text,
  } as Response;
}

function textResponse(body: string, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async (): Promise<unknown> => {
      throw new SyntaxError("Unexpected token");
    },
    text: async () => body,
  } as Response;
}

describe("Explore LQL query cancellation, rerun, retry, and loading states", () => {
  beforeEach(() => {
    capturedEnterCommand = null;
    vi.restoreAllMocks();
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      cortexUrl: "http://localhost:9312",
      activeCollector: "",
      activeEnvironment: "all",
      activeDatabaseConnection: "",
      apiKey: "",
      cortexApiKey: "",
      queryScopeRevision: 0,
    });
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100" }],
      activeTabId: "tab-1",
      history: [],
      tabRuntimes: {},
      tabGenerations: {},
      tabExecution: {},
      tabVisualState: {},
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows initial loader, refetches unchanged query on Run LQL, and aborts cleanly on Cancel", async () => {
    const lqlRequests: Array<{
      body: Record<string, unknown>;
      signal: AbortSignal | undefined;
      resolve: (res: Response) => void;
      reject: (err: unknown) => void;
    }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(jsonResponse({ connections: [] }));
      }
      if (url.includes("/lql/query")) {
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal ?? undefined;
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("The operation was aborted.", "AbortError")),
            { once: true },
          );
          lqlRequests.push({
            body: JSON.parse(String(init?.body ?? "{}")),
            signal,
            resolve,
            reject,
          });
        });
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderExplore();

    // Initial load: centered empty loader + Running... + Cancel
    await waitFor(() => expect(lqlRequests.length).toBe(1));
    expect(screen.getByRole("button", { name: /running\.\.\./i })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /cancel/i })).toBeTruthy();
    expect(screen.getByTestId("results-loading-empty")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /running lql query/i })).toBeTruthy();

    // Resolve initial load with a row
    await act(async () => {
      lqlRequests[0].resolve(
        jsonResponse({
          columns: ["event_id", "service", "level"],
          rows: [{ event_id: "evt-1", service: "api-gateway", level: "info" }],
          duration_ms: 42,
        }),
      );
    });

    await waitFor(() => expect(screen.getByText("42ms")).toBeTruthy());
    expect(screen.getAllByText("1 rows").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /run lql/i })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull();

    // Click Run LQL again without changing the query -> triggers second POST /lql/query
    fireEvent.click(screen.getByRole("button", { name: /run lql/i }));
    await waitFor(() => expect(lqlRequests.length).toBe(2));

    // Active refetch shows Running..., Cancel, progress bar, and translucent overlay over existing rows
    expect(screen.getByRole("button", { name: /running\.\.\./i })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /cancel/i })).toBeTruthy();
    expect(screen.getByTestId("results-loading-overlay")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /running lql query/i })).toBeTruthy();

    const historyCountBeforeCancel = useQueryStore.getState().history.length;

    // Click Cancel -> aborts second request, re-enables Run LQL, keeps prior rows, no error banner, no failed history
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    await waitFor(() => expect(lqlRequests[1].signal?.aborted).toBe(true));
    await waitFor(() => expect(screen.getByRole("button", { name: /run lql/i })).toHaveProperty("disabled", false));
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText("1 rows").length).toBeGreaterThanOrEqual(1);
    expect(useQueryStore.getState().history.length).toBe(historyCountBeforeCancel);
    expect(useQueryStore.getState().history.some((h) => Boolean(h.error))).toBe(false);
  });

  it("reruns unchanged query on Ctrl+Enter and executes latest tab/query/connection without stale closure", async () => {
    const lqlBodies: Record<string, unknown>[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(
          jsonResponse({
            connections: [{ name: "analytics", backend: "postgres" }],
          }),
        );
      }
      if (url.includes("/lql/query")) {
        lqlBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return Promise.resolve(
          jsonResponse({
            columns: ["service"],
            rows: [{ service: "auth-service" }],
            duration_ms: 12,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderExplore();

    await waitFor(() => expect(lqlBodies.length).toBe(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /run lql/i })).toHaveProperty("disabled", false));
    expect(capturedEnterCommand).toBeTypeOf("function");

    // Press Ctrl+Enter twice without changing the editor -> issues fresh POSTs each time
    await act(async () => {
      capturedEnterCommand?.();
    });
    await waitFor(() => expect(lqlBodies.length).toBe(2));

    await act(async () => {
      capturedEnterCommand?.();
    });
    await waitFor(() => expect(lqlBodies.length).toBe(3));
    expect(lqlBodies[1]?.query).toBe("from events | where timestamp >= ago(1h) | limit 100");
    expect(lqlBodies[2]?.query).toBe("from events | where timestamp >= ago(1h) | limit 100");

    // Switch tab, update query text, and change database connection, then press Ctrl+Enter
    fireEvent.click(screen.getByRole("button", { name: /new tab/i }));
    await act(async () => {
      useQueryStore.getState().updateActiveTabQuery('from events | where level = "error" | limit 10');
    });
    await waitFor(() => expect(screen.getByRole("option", { name: /analytics/i })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Database connection"), {
      target: { value: "analytics" },
    });

    await act(async () => {
      capturedEnterCommand?.();
    });

    await waitFor(() =>
      expect(
        lqlBodies.some(
          (b) =>
            b.query === 'from events | where timestamp >= ago(1h) | where level = "error" | limit 10' &&
            b.connection === "analytics",
        ),
      ).toBe(true),
    );
  });

  it("surfaces HTTP 400 LqlQueryError diagnostics immediately with zero retries", async () => {
    let lqlCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(jsonResponse({ connections: [] }));
      }
      if (url.includes("/lql/query")) {
        lqlCallCount += 1;
        return Promise.resolve(
          jsonResponse(
            {
              error: "Syntax error near 'fro'",
              diagnostics: [{ message: "expected 'from' keyword at column 1" }],
            },
            400,
          ),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "fro events" }],
      activeTabId: "tab-1",
      history: [],
    });

    renderExplore();

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(within(alert).getByText(/LQL Diagnostic Errors/)).toBeTruthy();
    expect(within(alert).getByText(/expected 'from' keyword at column 1/)).toBeTruthy();
    expect(lqlCallCount).toBe(1);
  });

  it("retries structured HTTP 408 timeout responses and recovers when a retry succeeds", async () => {
    let lqlCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(jsonResponse({ connections: [] }));
      }
      if (url.includes("/lql/query")) {
        lqlCallCount += 1;
        if (lqlCallCount === 1) {
          return Promise.resolve(
            jsonResponse({ error: "Query execution timed out" }, 408),
          );
        }
        return Promise.resolve(
          jsonResponse({
            columns: ["event_id", "service"],
            rows: [{ event_id: "evt-recovered", service: "checkout" }],
            duration_ms: 25,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderExplore();

    await waitFor(() => expect(screen.getByText("25ms")).toBeTruthy());
    expect(lqlCallCount).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retries structured HTTP 429 rate-limit responses up to 2 times before surfacing the error", async () => {
    let lqlCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(jsonResponse({ connections: [] }));
      }
      if (url.includes("/lql/query")) {
        lqlCallCount += 1;
        return Promise.resolve(
          jsonResponse({ error: "Rate limit exceeded; retry shortly" }, 429),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderExplore();

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(within(alert).getByText(/Rate limit exceeded; retry shortly/)).toBeTruthy();
    expect(lqlCallCount).toBe(3);
  });

  it("fails fast with zero retries on permanent non-JSON HTTP 4xx errors", async () => {
    let lqlCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return Promise.resolve(jsonResponse({ connections: [] }));
      }
      if (url.includes("/lql/query")) {
        lqlCallCount += 1;
        return Promise.resolve(textResponse("<html>403 Forbidden</html>", 403));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderExplore();

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(within(alert).getByText(/HTTP 403: <html>403 Forbidden<\/html>/)).toBeTruthy();
    expect(lqlCallCount).toBe(1);
  });
});
