// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryLqlEvents, getErrorGroups, getErrorKpiSummary } from "@/lib/api/events";
import { getQueryResultCompleteness, mergePaginatedQueryRows } from "@/lib/events/pagination";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { TablePanel } from "@/components/panels/TablePanel";
import ExplorePage from "@/pages/explore";
import ErrorsPage from "@/pages/errors";
import { useAppStore } from "@/stores/app.store";
import { DEFAULT_TAB_QUERY, useQueryStore } from "@/stores/query.store";
import type { Panel } from "@/types/dashboard";

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => (
    <textarea
      aria-label="LQL Editor"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

function renderWithProviders(ui: React.ReactElement, initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  useAppStore.setState({
    collectorUrl: "http://localhost:9308",
    cortexUrl: "http://localhost:9312",
    activeCollector: "",
    activeEnvironment: "all",
    apiKey: "",
    cortexApiKey: "",
    queryScopeRevision: 0,
  });
  useQueryStore.getState().invalidateExecutionScope();
  useQueryStore.setState({
    tabs: [
      {
        id: "tab-1",
        title: "Query 1",
        query: DEFAULT_TAB_QUERY,
        isPinned: false,
        activeView: "table",
        isVisualMode: false,
      },
    ],
    activeTabId: "tab-1",
    tabExecution: {},
    tabVisualState: {},
  });
});

afterEach(() => {
  cleanup();
});

describe("queryLqlEvents cursor pagination & AbortSignal contract", () => {
  it("sends cursor and page_size, forwards AbortSignal, and exposes truncation metadata", async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["timestamp", "service"],
        rows: [{ timestamp: "2026-12-11T00:00:00Z", service: "checkout" }],
        duration_ms: 19,
        row_count: 1,
        has_more: true,
        truncated: true,
        limit_applied: 500,
        next_cursor: "cur_page_2",
      }),
    } as Response);

    const result = await queryLqlEvents(
      "from events | sort timestamp desc",
      {},
      500,
      "primary",
      { cursor: "cur_page_1", pageSize: 500, signal: controller.signal },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.cursor).toBe("cur_page_1");
    expect(body.page_size).toBe(500);
    expect(body.limit).toBe(500);
    expect(body.connection).toBe("primary");

    expect(result.has_more).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.completeness).toBe("truncated");
    expect(result.limit_applied).toBe(500);
    expect(result.next_cursor).toBe("cur_page_2");
    expect(result.row_count).toBe(1);
  });

  it("preserves explicit unknown completeness when legacy collectors omit truncation metadata at the server limit", async () => {
    const legacyRows = Array.from({ length: 1000 }, (_, idx) => ({
      event_id: `legacy-evt-${idx + 1}`,
      service: "checkout",
    }));

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["event_id", "service"],
        rows: legacyRows,
        duration_ms: 28,
        row_count: 1000,
      }),
    } as Response);

    const result = await queryLqlEvents("from events | sort timestamp desc", {}, 1000);

    expect(result.rows).toHaveLength(1000);
    expect(result.has_more).toBeUndefined();
    expect(result.truncated).toBeUndefined();
    expect(result.next_cursor).toBeUndefined();
    expect(result.completeness).toBe("unknown");
    expect(getQueryResultCompleteness(result)).toBe("unknown");

    const merged = mergePaginatedQueryRows([result]);
    expect(merged.completeness).toBe("unknown");
    expect(merged.hasMore).toBe(false);
    expect(merged.isCompletenessUnknown).toBe(true);
    expect(merged.isIncomplete).toBe(true);
  });

  it("preserves explicit unknown completeness on empty metadata-free legacy responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["event_id", "service"],
        rows: [],
        duration_ms: 8,
        row_count: 0,
      }),
    } as Response);

    const result = await queryLqlEvents("from events | sort timestamp desc", {}, 1000);

    expect(result.rows).toHaveLength(0);
    expect(result.has_more).toBeUndefined();
    expect(result.truncated).toBeUndefined();
    expect(result.next_cursor).toBeUndefined();
    expect(result.completeness).toBe("unknown");
    expect(getQueryResultCompleteness(result)).toBe("unknown");

    const merged = mergePaginatedQueryRows([result]);
    expect(merged.completeness).toBe("unknown");
    expect(merged.hasMore).toBe(false);
    expect(merged.isCompletenessUnknown).toBe(true);
    expect(merged.isIncomplete).toBe(true);
  });

  it("queries server-side summarize aggregation in getErrorGroups without capping raw events", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["service", "error.type", "event_count"],
        rows: [{ service: "checkout", "error.type": "TimeoutError", event_count: 1450 }],
        row_count: 1,
        has_more: false,
        truncated: false,
        next_cursor: "",
      }),
    } as Response);

    const res = await getErrorGroups({ service: "checkout", timeWindow: "24h", limit: 200 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.query).toContain("summarize event_count = count() by service, error.type");
    expect(body.query).toContain("sort event_count desc");
    expect(body.query).not.toContain("| take ");
    expect(body.limit).toBe(200);
    expect(res.rows[0]?.event_count).toBe(1450);
  });

  it.each([
    { next_cursor: "" },
    { next_cursor: "unexpected-cursor" },
    { next_cursor: "", total_count: 2 },
    { next_cursor: "", row_count: undefined },
    { next_cursor: "", truncated: true },
    { next_cursor: "", has_more: true },
    { next_cursor: "", columns: ["total_errors", "failing_services"] },
    { next_cursor: "", rows: [{ total_errors: 2450, distinct_error_types: -1, failing_services: 6 }] },
    { next_cursor: "", rows: [{ total_errors: 2450, distinct_error_types: 18, failing_services: 6 }, {}] },
  ])("accepts only a complete server-side aggregate: %j", async (metadata) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["total_errors", "distinct_error_types", "failing_services"],
        rows: [{ total_errors: 2450, distinct_error_types: 18, failing_services: 6 }],
        row_count: 1,
        has_more: false,
        truncated: false,
        ...metadata,
      }),
    } as Response);

    const summary = await getErrorKpiSummary();
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.query).toContain("summarize");
    expect(body.query).toContain("count()");
    expect(body.query).toContain("dcount(");

    const complete = metadata.next_cursor === "" && Object.keys(metadata).length === 1;
    expect(summary).toEqual(
      complete ? { totalErrors: 2450, distinctErrorTypes: 18, failingServices: 6 } : null,
    );
  });
});

describe("EventDataGrid sparse field discovery", () => {
  it("discovers sparse attributes appearing after row 100 without dropping columns", () => {
    const events = Array.from({ length: 130 }, (_, idx) => ({
      event_id: `evt-${idx}`,
      timestamp: `2026-12-11T00:00:${String(idx % 60).padStart(2, "0")}Z`,
      service: "checkout",
      ...(idx === 125 ? { late_sparse_attr: "discovered-after-100" } : {}),
    }));

    render(
      <EventDataGrid
        events={events}
        columns={["event_id", "timestamp", "service"]}
        onSelectEvent={() => {}}
      />,
    );

    // 4 total columns discovered: 3 server columns + late_sparse_attr on row 125
    expect(screen.getByRole("button", { name: /Columns \(4 of 4\)/ })).toBeTruthy();
    expect(screen.getByText("late_sparse_attr")).toBeTruthy();
  });
});

describe("TablePanel pagination, column selector, and truncation badge", () => {
  const panel: Panel = {
    id: "panel-table-1",
    title: "Checkout Events",
    type: "table",
    query: 'from events | where service = "checkout"',
    position: { x: 0, y: 0, w: 12, h: 6 },
  };

  it("paginates rows beyond 50, exposes column selector for >6 columns, and surfaces server truncation", async () => {
    const columns = ["col1", "col2", "col3", "col4", "col5", "col6", "col7", "col8"];
    const rows = Array.from({ length: 75 }, (_, idx) => ({
      col1: `row-${idx + 1}`,
      col2: "checkout",
      col3: "info",
      col4: 200,
      col5: idx,
      col6: "us-east-1",
      col7: `hidden-${idx + 1}`,
      col8: `extra-${idx + 1}`,
    }));

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns,
        rows,
        duration_ms: 14,
        row_count: 75,
        has_more: true,
        truncated: true,
        limit_applied: 500,
        next_cursor: "cur_next",
      }),
    } as Response);

    renderWithProviders(<TablePanel panel={panel} />);

    await waitFor(() => {
      expect(screen.getByText("row-1")).toBeTruthy();
    });

    // Server truncation badge and notice are visible
    expect(screen.getByText("Truncated")).toBeTruthy();
    expect(screen.getByText(/Showing first 75 rows/)).toBeTruthy();

    // Column selector exposes hidden columns beyond 6
    expect(screen.getByRole("button", { name: /Columns \(6 of 8\)/ })).toBeTruthy();

    // Pagination controls exist for rows beyond 50
    expect(screen.getByText(/Showing 1–50 of 75 rows/)).toBeTruthy();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    expect(screen.queryByText("row-51")).toBeNull();

    // Navigate to page 2
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("row-51")).toBeTruthy();
    expect(screen.getByText("row-75")).toBeTruthy();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  });

  it("restores all columns when refreshing from 7 columns (only A selected) to 3 columns (A/B/C) while preserving larger-set overrides", async () => {
    const responses = [
      {
        columns: ["A", "B", "C", "D", "E", "F", "G"],
        rows: [{ A: "a-1", B: "b-1", C: "c-1", D: "d-1", E: "e-1", F: "f-1", G: "g-1" }],
      },
      {
        columns: ["A", "B", "C", "D", "E", "F", "G", "H"],
        rows: [{ A: "a-2", B: "b-2", C: "c-2", D: "d-2", E: "e-2", F: "f-2", G: "g-2", H: "h-2" }],
      },
      {
        columns: ["A", "B", "C"],
        rows: [{ A: "a-3", B: "b-3", C: "c-3" }],
      },
    ];
    let responseIndex = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      const payload = responses[Math.min(responseIndex, responses.length - 1)]!;
      return {
        ok: true,
        json: async () => ({
          ...payload,
          duration_ms: 8,
          row_count: payload.rows.length,
          has_more: false,
          truncated: false,
          limit_applied: 500,
          next_cursor: "",
        }),
      } as Response;
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, retryDelay: 0 } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TablePanel panel={panel} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("a-1")).toBeTruthy();
    });

    // Open column chooser for the 7-column result and uncheck B..F so only A remains selected
    for (const col of ["B", "C", "D", "E", "F"]) {
      fireEvent.click(screen.getByRole("button", { name: /Columns \(\d+ of 7\)/ }));
      const menuItem = await screen.findByRole("menuitem", { name: col });
      fireEvent.click(menuItem);
    }

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Columns \(1 of 7\)/ })).toBeTruthy();
    });
    expect(screen.getByText("a-1")).toBeTruthy();
    expect(screen.queryByText("b-1")).toBeNull();
    expect(screen.queryByText("c-1")).toBeNull();

    // Refresh in the same mounted panel to an 8-column result: manual override (only A) is preserved
    responseIndex = 1;
    await client.refetchQueries();
    await waitFor(() => {
      expect(screen.getByText("a-2")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Columns \(1 of 8\)/ })).toBeTruthy();
    expect(screen.queryByText("b-2")).toBeNull();
    expect(screen.queryByText("c-2")).toBeNull();

    // Refresh in the same mounted panel to a 3-column result (A/B/C): B and C are restored and visible
    responseIndex = 2;
    await client.refetchQueries();
    await waitFor(() => {
      expect(screen.getByText("a-3")).toBeTruthy();
    });
    expect(screen.getByRole("columnheader", { name: "A" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "B" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "C" })).toBeTruthy();
    expect(screen.getByText("b-3")).toBeTruthy();
    expect(screen.getByText("c-3")).toBeTruthy();
  });

  it("surfaces unknown completeness warning on legacy responses at the 500-row panel limit without claiming complete results", async () => {
    const legacyRows = Array.from({ length: 500 }, (_, idx) => ({
      event_id: `legacy-row-${idx + 1}`,
      service: "checkout",
      level: "info",
    }));

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["event_id", "service", "level"],
        rows: legacyRows,
        duration_ms: 16,
        row_count: 500,
      }),
    } as Response);

    renderWithProviders(<TablePanel panel={panel} />);

    await waitFor(() => {
      expect(screen.getByText("legacy-row-1")).toBeTruthy();
    });

    expect(screen.getByText("Completeness unknown")).toBeTruthy();
    expect(screen.getByText(/Showing 500 rows \(completeness unknown — may be capped\)/)).toBeTruthy();
    expect(screen.queryByText("Truncated")).toBeNull();
    expect(screen.getByText(/Showing 1–50 of 500 rows/)).toBeTruthy();
    expect(screen.getByText("Page 1 of 10")).toBeTruthy();
  });

  it("surfaces unknown completeness in header and empty panel state on empty metadata-free legacy responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["event_id", "service", "level"],
        rows: [],
        duration_ms: 7,
        row_count: 0,
      }),
    } as Response);

    renderWithProviders(<TablePanel panel={panel} />);

    await waitFor(() => {
      expect(screen.getByText("Completeness unknown")).toBeTruthy();
    });

    expect(
      screen.getByText(/Showing 0 rows \(completeness unknown — response may be incomplete\)/),
    ).toBeTruthy();
    expect(screen.queryByText("No tabular data found.")).toBeNull();
    expect(screen.queryByText("Truncated")).toBeNull();
  });

  it("shows standard empty panel state without completeness warning when empty response includes complete metadata", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ["event_id", "service", "level"],
        rows: [],
        duration_ms: 7,
        row_count: 0,
        has_more: false,
        truncated: false,
        next_cursor: "",
      }),
    } as Response);

    renderWithProviders(<TablePanel panel={panel} />);

    await waitFor(() => {
      expect(screen.getByText("No tabular data found.")).toBeTruthy();
    });

    expect(screen.queryByText("Completeness unknown")).toBeNull();
    expect(screen.queryByText("Truncated")).toBeNull();
  });
});

describe("ExploreWorkspace cursor pagination and truncation banner", () => {
  it("shows truncation banner and Load more when has_more is true, then hides both after loading remaining rows", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (!body.cursor) {
        return {
          ok: true,
          json: async () => ({
            columns: ["event_id", "service", "level"],
            rows: [
              { event_id: "evt-1", service: "checkout", level: "error" },
              { event_id: "evt-2", service: "checkout", level: "info" },
            ],
            duration_ms: 42,
            row_count: 2,
            has_more: true,
            truncated: true,
            limit_applied: 1000,
            next_cursor: "cursor_page_2",
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "service", "level"],
          rows: [{ event_id: "evt-3", service: "checkout", level: "warn" }],
          duration_ms: 18,
          row_count: 1,
          has_more: false,
          truncated: false,
          limit_applied: 1000,
          next_cursor: "",
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ['/explore?q=from%20events%20%7C%20where%20service%20%3D%20%22checkout%22'],
    );

    await waitFor(() => {
      expect(screen.getByText(/Showing first 2 rows\. More matching events exist on the server\./)).toBeTruthy();
    });

    const loadMoreBtn = screen.getByRole("button", { name: "Load more" });
    expect(loadMoreBtn).toBeTruthy();

    fireEvent.click(loadMoreBtn);

    await waitFor(() => {
      expect(screen.getByText("evt-3")).toBeTruthy();
    });

    // After loading the final page (has_more: false), server-truncation copy and Load more are hidden,
    // while offset-pagination incompleteness stays visible instead of signaling a guaranteed complete snapshot
    expect(screen.queryByText(/More matching events exist on the server/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(screen.getByText(/Offset pagination is not snapshot-isolated/)).toBeTruthy();
    expect(screen.getByText("Incomplete")).toBeTruthy();

    // Verify second request sent next_cursor
    const lqlCalls = fetchMock.mock.calls
      .filter(([url]) => String(url).includes("/lql/query"))
      .map(([, init]) => JSON.parse(String(init?.body ?? "{}")));
    expect(lqlCalls).toHaveLength(2);
    expect(lqlCalls[1]?.cursor).toBe("cursor_page_2");
  });

  it("preserves legitimate identical rows across offset pages even when event_id matches and keeps incompleteness visible", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (!body.cursor) {
        return {
          ok: true,
          json: async () => ({
            columns: ["event_id", "service", "level"],
            rows: [
              { event_id: "evt-10", service: "checkout", level: "error" },
              { event_id: "evt-9", service: "checkout", level: "info" },
            ],
            duration_ms: 30,
            row_count: 2,
            has_more: true,
            truncated: true,
            limit_applied: 1000,
            next_cursor: "cursor_offset_2",
          }),
        } as Response;
      }
      // Identical row across page boundary (e.g., arbitrary projection without result identity guarantee)
      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "service", "level"],
          rows: [
            { event_id: "evt-9", service: "checkout", level: "info" },
            { event_id: "evt-8", service: "checkout", level: "warn" },
          ],
          duration_ms: 15,
          row_count: 2,
          has_more: false,
          truncated: false,
          limit_applied: 1000,
          next_cursor: "",
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ['/explore?q=from%20events%20%7C%20project%20event_id%2C%20service%2C%20level'],
    );

    await waitFor(() => {
      expect(screen.getByText("evt-9")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => {
      expect(screen.getByText("evt-8")).toBeTruthy();
    });

    // Identical row across pages is preserved rather than deleted without a result identity guarantee
    expect(screen.getAllByText("evt-9")).toHaveLength(2);
    expect(screen.getAllByText("4 rows").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("3 rows")).toBeNull();

    // Load more is gone, but incompleteness remains visible
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(screen.getByText("Incomplete")).toBeTruthy();
    expect(
      screen.getByText(/Loaded 4 rows across 2 offset-based pages\. Offset pagination is not snapshot-isolated/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
  });

  it("preserves distinct arbitrary query result rows that share an event_id across pages", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (!body.cursor) {
        return {
          ok: true,
          json: async () => ({
            columns: ["event_id", "tag", "occurrences"],
            rows: [
              { event_id: "evt-shared", tag: "alpha", occurrences: 3 },
            ],
            duration_ms: 21,
            row_count: 1,
            has_more: true,
            truncated: true,
            limit_applied: 1000,
            next_cursor: "cursor_arbitrary_2",
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "tag", "occurrences"],
          rows: [
            { event_id: "evt-shared", tag: "beta", occurrences: 7 },
          ],
          duration_ms: 19,
          row_count: 1,
          has_more: false,
          truncated: false,
          limit_applied: 1000,
          next_cursor: "",
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ["/explore?q=from%20events%20%7C%20summarize%20occurrences%20%3D%20count()%20by%20event_id%2C%20tag"],
    );

    await waitFor(() => {
      expect(screen.getByText("alpha")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => {
      expect(screen.getByText("beta")).toBeTruthy();
    });

    // Both distinct rows sharing event_id "evt-shared" must remain visible
    expect(screen.getByText("alpha")).toBeTruthy();
    expect(screen.getByText("beta")).toBeTruthy();
    expect(screen.getAllByText("evt-shared")).toHaveLength(2);
    expect(screen.getAllByText("2 rows").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Offset pagination is not snapshot-isolated/)).toBeTruthy();
  });

  it("preserves loaded rows, columns, and incomplete indicator on a failed second page and retries the failed page", async () => {
    let failPage2 = true;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (!body.cursor) {
        return {
          ok: true,
          json: async () => ({
            columns: ["event_id", "service", "custom_col"],
            rows: [
              { event_id: "evt-p1-a", service: "checkout", custom_col: "val-a" },
              { event_id: "evt-p1-b", service: "checkout", custom_col: "val-b" },
            ],
            duration_ms: 25,
            row_count: 2,
            has_more: true,
            truncated: true,
            limit_applied: 1000,
            next_cursor: "cursor_page_2",
          }),
        } as Response;
      }

      if (failPage2) {
        return {
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
          text: async () => JSON.stringify({ error: "Backend timeout while loading page 2" }),
          json: async () => ({ error: "Backend timeout while loading page 2" }),
        } as Response;
      }

      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "service", "custom_col"],
          rows: [{ event_id: "evt-p2-c", service: "checkout", custom_col: "val-c" }],
          duration_ms: 17,
          row_count: 1,
          has_more: false,
          truncated: false,
          limit_applied: 1000,
          next_cursor: "",
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ['/explore?q=from%20events%20%7C%20where%20service%20%3D%20%22checkout%22'],
    );

    await waitFor(() => {
      expect(screen.getByText("evt-p1-a")).toBeTruthy();
      expect(screen.getByText("evt-p1-b")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    // Page 2 fails: error is surfaced and retry is exposed while page 1 rows, columns, and incomplete indicator remain
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Backend timeout while loading page 2");
    });

    expect(screen.getByText("evt-p1-a")).toBeTruthy();
    expect(screen.getByText("evt-p1-b")).toBeTruthy();
    expect(screen.getByText("val-a")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Columns \(3 of 3\)/ })).toBeTruthy();
    expect(screen.getByText("Truncated")).toBeTruthy();
    expect(
      screen.getByText(/Showing first 2 rows\. More matching events exist on the server\./),
    ).toBeTruthy();
    expect(screen.queryByText("Data Grid (Query failed)")).toBeNull();
    expect(screen.queryByText("Facets unavailable")).toBeNull();
    expect(screen.queryByText("Query failed")).toBeNull();

    const retryNextPageBtn = screen.getByRole("button", { name: "Retry next page" });
    expect(retryNextPageBtn).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry next 1,000" })).toBeTruthy();

    const lqlCallsBeforeRetry = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("/lql/query"),
    ).length;

    // Retry the failed page using the same cursor
    failPage2 = false;
    fireEvent.click(retryNextPageBtn);

    await waitFor(() => {
      expect(screen.getByText("evt-p2-c")).toBeTruthy();
    });

    expect(screen.getByText("evt-p1-a")).toBeTruthy();
    expect(screen.getByText("evt-p1-b")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Incomplete")).toBeTruthy();

    const lqlCalls = fetchMock.mock.calls
      .filter(([url]) => String(url).includes("/lql/query"))
      .map(([, init]) => JSON.parse(String(init?.body ?? "{}")));
    expect(lqlCalls.length).toBe(lqlCallsBeforeRetry + 1);
    expect(lqlCalls[0]?.cursor).toBeUndefined();
    expect(lqlCalls[lqlCalls.length - 1]?.cursor).toBe("cursor_page_2");
  });

  it("warns when a legacy collector omits truncation metadata on a 1,000-row result at the server limit", async () => {
    const legacyRows = Array.from({ length: 1000 }, (_, idx) => ({
      event_id: `legacy-explore-${idx + 1}`,
      service: "checkout",
      level: "info",
    }));

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "service", "level"],
          rows: legacyRows,
          duration_ms: 35,
          row_count: 1000,
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ['/explore?q=from%20events%20%7C%20where%20service%20%3D%20%22checkout%22'],
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /Showing 1,000 rows\. Collector did not return truncation metadata — results may be capped at the server limit and cannot be confirmed complete\./,
        ),
      ).toBeTruthy();
    });

    expect(screen.getByText("Completeness unknown")).toBeTruthy();
    expect(screen.queryByText("Truncated")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("surfaces unknown completeness warning on empty metadata-free legacy responses in Explore", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, json: async () => ({ connections: [] }) } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["event_id", "service", "level"],
          rows: [],
          duration_ms: 9,
          row_count: 0,
        }),
      } as Response;
    });

    renderWithProviders(
      <ExplorePage />,
      ['/explore?q=from%20events%20%7C%20where%20service%20%3D%20%22checkout%22'],
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /Showing 0 rows\. Collector did not return truncation metadata — results may be capped at the server limit and cannot be confirmed complete\./,
        ),
      ).toBeTruthy();
    });

    expect(screen.getByText("Completeness unknown")).toBeTruthy();
    expect(screen.queryByText("Truncated")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});

describe("mergePaginatedQueryRows", () => {
  it("reports complete for a single non-truncated page and incomplete for multi-page offset views without deleting identical rows", () => {
    const singleComplete = mergePaginatedQueryRows([
      {
        columns: ["event_id"],
        rows: [{ event_id: "e1" }],
        has_more: false,
        truncated: false,
        next_cursor: "",
      },
    ]);
    expect(singleComplete.isIncomplete).toBe(false);
    expect(singleComplete.isOffsetPaginated).toBe(false);
    expect(singleComplete.rows).toEqual([{ event_id: "e1" }]);

    const multiPageWithIdenticalRow = mergePaginatedQueryRows([
      {
        columns: ["event_id", "service"],
        rows: [
          { event_id: "e1", service: "checkout" },
          { event_id: "e2", service: "checkout" },
        ],
        has_more: true,
        truncated: true,
        next_cursor: "c2",
      },
      {
        columns: ["event_id", "service"],
        rows: [
          { service: "checkout", event_id: "e2" },
          { event_id: "e3", service: "payments" },
        ],
        has_more: false,
        truncated: false,
        next_cursor: "",
      },
    ]);
    expect(multiPageWithIdenticalRow.rows.map((r) => r.event_id)).toEqual(["e1", "e2", "e2", "e3"]);
    expect(multiPageWithIdenticalRow.isOffsetPaginated).toBe(true);
    expect(multiPageWithIdenticalRow.hasMore).toBe(false);
    expect(multiPageWithIdenticalRow.isIncomplete).toBe(true);
  });

  it("preserves both identical and distinct arbitrary query result rows sharing event_id across pages", () => {
    const arbitraryQueryPages = mergePaginatedQueryRows([
      {
        columns: ["event_id", "tag", "meta"],
        rows: [
          { event_id: "evt-1", tag: "alpha", meta: { step: 1, flags: ["a", "b"] } },
          { event_id: "evt-2", tag: "alpha", meta: { step: 1, flags: ["a"] } },
        ],
        has_more: true,
        truncated: true,
        next_cursor: "c2",
      },
      {
        columns: ["event_id", "tag", "meta"],
        rows: [
          // Legitimate identical projected row must NOT be deleted without a result identity guarantee
          { event_id: "evt-2", tag: "alpha", meta: { flags: ["a"], step: 1 } },
          // Distinct rows sharing event_id "evt-1" / "evt-2" must also be preserved
          { event_id: "evt-1", tag: "beta", meta: { step: 1, flags: ["a", "b"] } },
          { event_id: "evt-1", tag: "alpha", meta: { step: 2, flags: ["a", "b"] } },
          { event_id: "evt-2", tag: "alpha", meta: { step: 1, flags: ["b"] } },
        ],
        has_more: false,
        truncated: false,
        next_cursor: "",
      },
    ]);

    expect(arbitraryQueryPages.rows).toEqual([
      { event_id: "evt-1", tag: "alpha", meta: { step: 1, flags: ["a", "b"] } },
      { event_id: "evt-2", tag: "alpha", meta: { step: 1, flags: ["a"] } },
      { event_id: "evt-2", tag: "alpha", meta: { flags: ["a"], step: 1 } },
      { event_id: "evt-1", tag: "beta", meta: { step: 1, flags: ["a", "b"] } },
      { event_id: "evt-1", tag: "alpha", meta: { step: 2, flags: ["a", "b"] } },
      { event_id: "evt-2", tag: "alpha", meta: { step: 1, flags: ["b"] } },
    ]);
    expect(arbitraryQueryPages.isIncomplete).toBe(true);
  });

  it("preserves repeated rows across pages when arbitrary query output omits event_id", () => {
    const projectedPages = mergePaginatedQueryRows([
      {
        columns: ["service", "level"],
        rows: [{ service: "checkout", level: "info" }],
        has_more: true,
        truncated: true,
        next_cursor: "c2",
      },
      {
        columns: ["service", "level"],
        rows: [{ service: "checkout", level: "info" }],
        has_more: false,
        truncated: false,
        next_cursor: "",
      },
    ]);

    expect(projectedPages.rows).toHaveLength(2);
    expect(projectedPages.isIncomplete).toBe(true);
  });
});

describe("ErrorsPage server-aggregated KPIs and truncation disclosure", () => {
  it("uses scoped server KPIs and labels the group sample when a summary is incomplete", async () => {
    const aggregateQueries: string[] = [];
    const groupQueries: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const q = String(body.query ?? "");
      if (q.includes("summarize total_errors")) {
        aggregateQueries.push(q);
        const scoped = q.includes('service = "checkout"') && q.includes('environment = "production"');
        const invalid = q.includes("ago(1h)");
        const row = invalid
          ? { total_errors: 9999, distinct_error_types: 1, failing_services: 2 }
          : { total_errors: scoped ? 101 : 3201, distinct_error_types: 1, failing_services: 2 };
        return {
          ok: true,
          json: async () => ({
            columns: Object.keys(row),
            rows: [row],
            row_count: 1,
            has_more: false,
            truncated: false,
            next_cursor: invalid ? "contradictory-cursor" : "",
          }),
        } as Response;
      }
      if (q.includes("distinct service")) {
        return {
          ok: true,
          json: async () => ({
            columns: ["service"],
            rows: [{ service: "checkout" }, { service: "payments" }],
            has_more: false,
            truncated: false,
            next_cursor: "",
          }),
        } as Response;
      }
      if (q.includes("distinct environment")) {
        return {
          ok: true,
          json: async () => ({
            columns: ["environment"],
            rows: [{ environment: "production" }],
            has_more: false,
            truncated: false,
            next_cursor: "",
          }),
        } as Response;
      }
      groupQueries.push(q);
      return {
        ok: true,
        json: async () => ({
          columns: ["service", "error.type", "error.code", "event_count", "first_seen", "last_seen", "sample_message"],
          rows: [
            {
              service: "checkout",
              "error.type": "TimeoutError",
              "error.code": "ERR_504",
              event_count: 1450,
              first_seen: "2026-12-11T08:00:00.000Z",
              last_seen: "2026-12-11T10:00:00.000Z",
              sample_message: "upstream timeout",
            },
            {
              service: "payments",
              "error.type": "TimeoutError",
              "error.code": "ERR_402",
              event_count: 1000,
              first_seen: "2026-12-11T09:00:00.000Z",
              last_seen: "2026-12-11T09:59:00.000Z",
              sample_message: "card declined",
            },
          ],
          row_count: 2,
          has_more: true,
          truncated: true,
          limit_applied: 200,
          next_cursor: "err_cursor_2",
        }),
      } as Response;
    });

    renderWithProviders(<ErrorsPage />);

    await waitFor(() => expect(screen.getByText("3,201")).toBeTruthy());
    expect(screen.queryByText("2,450+")).toBeNull();
    const typeCard = screen.getByText("Distinct Error Types").parentElement;
    expect(typeCard?.textContent).toBe("Distinct Error Types1");
    expect(screen.getByText("Server counts; distinct counts may be approximate.")).toBeTruthy();
    expect(screen.getByText("Partial sample")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Filter by service"), { target: { value: "checkout" } });
    await waitFor(() =>
      expect(aggregateQueries.some((q) => q.includes('service = "checkout"'))).toBe(true),
    );
    fireEvent.change(screen.getByLabelText("Filter by environment"), { target: { value: "production" } });
    await waitFor(() => expect(screen.getByText("101")).toBeTruthy());

    const scopedWhere = '(level = "error" or level = "fatal") and timestamp >= ago(24h) and service = "checkout" and environment = "production"';
    expect(aggregateQueries.some((q) => q.includes(`where ${scopedWhere} | summarize`))).toBe(true);
    expect(groupQueries.some((q) => q.includes(`where ${scopedWhere} | summarize`))).toBe(true);

    fireEvent.change(screen.getByLabelText("Time window"), { target: { value: "1h" } });
    await waitFor(() => {
      expect(aggregateQueries.some((q) => q.includes("ago(1h)"))).toBe(true);
      expect(screen.getByText("2,450+")).toBeTruthy();
      expect(screen.getByText("KPI totals based on loaded error groups.")).toBeTruthy();
      expect(typeCard?.textContent).toBe("Distinct Error Types1+");
    });
    expect(screen.queryByText("9,999")).toBeNull();
    expect(screen.queryByText("Server counts; distinct counts may be approximate.")).toBeNull();

    const requests = aggregateQueries.length;
    fireEvent.change(screen.getByLabelText("Time window"), { target: { value: "24h" } });
    await waitFor(() => expect(screen.getByText("101")).toBeTruthy());
    expect(aggregateQueries).toHaveLength(requests);

    expect(screen.getAllByText("TimeoutError")).toHaveLength(2);
  });

  it("does not claim complete error groups or KPI totals on legacy responses at the 200-group server limit", async () => {
    const legacyGroupRows = Array.from({ length: 200 }, (_, idx) => ({
      service: `svc-${idx % 10}`,
      "error.type": `LegacyError_${idx + 1}`,
      "error.code": `ERR_${idx + 1}`,
      event_count: 5,
      first_seen: "2026-12-11T08:00:00.000Z",
      last_seen: "2026-12-11T10:00:00.000Z",
      sample_message: `legacy failure ${idx + 1}`,
    }));

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const q = String(body.query ?? "");
      if (q.includes("summarize total_errors")) {
        // Legacy collector response omits has_more/truncated/next_cursor
        return {
          ok: true,
          json: async () => ({
            columns: ["total_errors", "distinct_error_types", "failing_services"],
            rows: [{ total_errors: 1000, distinct_error_types: 200, failing_services: 10 }],
            row_count: 1,
          }),
        } as Response;
      }
      if (q.includes("distinct service") || q.includes("distinct environment")) {
        return {
          ok: true,
          json: async () => ({
            columns: ["service"],
            rows: [],
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["service", "error.type", "error.code", "event_count", "first_seen", "last_seen", "sample_message"],
          rows: legacyGroupRows,
          row_count: 200,
        }),
      } as Response;
    });

    renderWithProviders(<ErrorsPage />);

    await waitFor(() => {
      expect(screen.getByText("Completeness unknown")).toBeTruthy();
    });

    expect(screen.getByText("1,000+")).toBeTruthy();
    expect(screen.getByText("200+")).toBeTruthy();
    expect(screen.getByText("10+")).toBeTruthy();
    expect(
      screen.getByText(
        "KPI totals based on loaded error groups only; collector did not report truncation metadata so totals may be incomplete.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Server counts; distinct counts may be approximate.")).toBeNull();
  });

  it("does not show definitive zero totals or empty confirmation on empty metadata-free legacy responses", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const q = String(body.query ?? "");
      if (q.includes("summarize total_errors")) {
        return {
          ok: true,
          json: async () => ({
            columns: ["total_errors", "distinct_error_types", "failing_services"],
            rows: [],
            row_count: 0,
          }),
        } as Response;
      }
      if (q.includes("distinct service") || q.includes("distinct environment")) {
        return {
          ok: true,
          json: async () => ({
            columns: ["service"],
            rows: [],
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          columns: ["service", "error.type", "error.code", "event_count", "first_seen", "last_seen", "sample_message"],
          rows: [],
          row_count: 0,
        }),
      } as Response;
    });

    renderWithProviders(<ErrorsPage />);

    await waitFor(() => {
      expect(screen.getByText("Completeness unknown")).toBeTruthy();
    });

    expect(screen.getAllByText("0+")).toHaveLength(3);
    expect(screen.queryByText("0")).toBeNull();
    expect(
      screen.getByText(
        "KPI totals based on loaded error groups only; collector did not report truncation metadata so totals may be incomplete.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "No error groups returned, but collector did not report truncation metadata so results may be incomplete.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("No error events recorded in the active scope.")).toBeNull();
    expect(screen.queryByText("Server counts; distinct counts may be approximate.")).toBeNull();
  });
});
