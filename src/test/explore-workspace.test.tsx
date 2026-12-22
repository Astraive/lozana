// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExplorePage from "@/pages/explore";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";

const completionInputs = vi.hoisted(() => ({
  editor: undefined as (() => string[]) | undefined,
  visual: [] as string[],
}));

const mockQueryLqlEvents = vi.fn();
const mockSetValue = vi.fn();
const mockUseCollectorSchema = vi.fn();

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: vi.fn().mockResolvedValue([]),
    queryLqlEvents: (...args: unknown[]) => mockQueryLqlEvents(...args),
    checkLqlQuery: vi.fn().mockResolvedValue({ ok: true, diagnostics: [] }),
  };
});

vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useCollectorSchema: () => mockUseCollectorSchema(),
  };
});

vi.mock("@/components/lql/ExploreQueryEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/lql/ExploreQueryEditor")>();
  return {
    ...actual,
    ExploreQueryEditor: (props: ComponentProps<typeof actual.ExploreQueryEditor>) => {
      completionInputs.editor = props.getCustomAttributes;
      return <actual.ExploreQueryEditor {...props} />;
    },
  };
});

vi.mock("@/components/lql/VisualQueryBuilder", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/lql/VisualQueryBuilder")>();
  return {
    ...actual,
    VisualQueryBuilder: (props: ComponentProps<typeof actual.VisualQueryBuilder>) => {
      completionInputs.visual = props.availableCustomAttributes ?? [];
      return <actual.VisualQueryBuilder {...props} />;
    },
  };
});

vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) => {
    if (onMount && !mockSetValue.mock.calls.length) {
      // no-op mount stub
    }
    return (
      <textarea
        data-testid="monaco-editor-mock"
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));

const sampleRows = [
  {
    event_id: "evt-1",
    timestamp: "2026-12-11T14:22:09.412Z",
    service: "checkout-api",
    level: "error",
    event: "http.request",
    duration_ms: 1184,
    status_code: 500,
    route: "/v1/checkout",
    environment: "prod-us-east-1",
    attrs: { customer_tier: "enterprise" },
  },
  {
    event_id: "evt-2",
    timestamp: "2026-12-11T14:22:08.904Z",
    service: "billing-api",
    level: "warn",
    event: "http.request",
    duration_ms: 420,
    status_code: 429,
    route: "/v1/invoices",
    environment: "prod-us-east-1",
    attrs: { customer_tier: "pro" },
  },
];

function renderExplore() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ExploreWorkspace stage-aware rewriter & docked inspector", () => {
  beforeEach(() => {
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      cachedAttributes: [],
      cachedAttributesByConnection: {},
      cachedAttributesRevision: null,
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
      tabExecution: {},
      tabVisualState: {},
    });

    mockUseCollectorSchema.mockReturnValue({ data: undefined });
    completionInputs.editor = undefined;
    completionInputs.visual = [];
    mockQueryLqlEvents.mockResolvedValue({
      columns: ["timestamp", "service", "level", "event", "duration_ms", "status_code", "route"],
      rows: sampleRows,
      duration_ms: 42,
      has_more: false,
      truncated: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("rewrites and auto-executes LQL before limit 100 on facet filter and group-by", async () => {
    renderExplore();

    // Wait for initial query execution to populate table
    const table = await screen.findByRole("table");

    // Click include on a grid cell
    fireEvent.click(within(table).getByRole("button", { name: "Include service = checkout-api" }));

    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "checkout-api" | limit 100',
    );
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout-api" | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });

    // Click group-by on route facet
    fireEvent.click(screen.getByTitle("Group by route"));
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "checkout-api" | summarize count() by route | limit 100',
    );
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout-api" | summarize count() by route | limit 100',
        {},
        1000,
        undefined,
        {
          cursor: undefined,
          pageSize: 1000,
          signal: expect.any(AbortSignal),
        },
      );
    });
  });

  it("never carries synthetic completion names across Collector query scopes", async () => {
    const original = useAppStore.getState();
    try {
      const scopeA = "synthetic-completion-a";
      const scopeB = "synthetic-completion-b";
      original.setActiveDatabaseConnection(scopeA);
      mockQueryLqlEvents.mockResolvedValueOnce({
        rows: [{ attrs: { synthetic_scope_a: true } }],
        columns: [],
        duration_ms: 1,
      });
      mockUseCollectorSchema.mockReturnValue({ data: { custom_attributes: ["attrs.synthetic_schema_a"] } });
      renderExplore();

      await waitFor(() => {
        expect(completionInputs.editor?.()).toEqual([
          "attrs.synthetic_schema_a",
          "attrs.synthetic_scope_a",
        ]);
      });
      const oldGetter = completionInputs.editor;

      mockQueryLqlEvents.mockImplementationOnce(() => new Promise(() => {}));
      mockUseCollectorSchema.mockReturnValue({ data: undefined });
      act(() => {
        original.setActiveDatabaseConnection(scopeB);
        expect(oldGetter?.()).toEqual([]);
      });
      expect(completionInputs.editor?.()).toEqual([]);

      mockQueryLqlEvents.mockResolvedValueOnce({
        rows: [{ attrs: { synthetic_scope_b: true } }],
        columns: [],
        duration_ms: 1,
      });
      mockUseCollectorSchema.mockReturnValue({ data: { custom_attributes: ["attrs.synthetic_schema_b"] } });
      act(() => {
        void useQueryStore.getState().executeTabQuery("tab-1", "from events | limit 100", scopeB);
      });
      await waitFor(() => {
        expect(completionInputs.editor?.()).toEqual([
          "attrs.synthetic_schema_b",
          "attrs.synthetic_scope_b",
        ]);
      });

      fireEvent.click(screen.getByRole("button", { name: "Visual Builder" }));
      expect(completionInputs.visual).toEqual(["attrs.synthetic_schema_b", "attrs.synthetic_scope_b"]);

      mockQueryLqlEvents.mockImplementationOnce(() => new Promise(() => {}));
      mockUseCollectorSchema.mockReturnValue({ data: undefined });
      act(() => original.setActiveDatabaseConnection(scopeA));
      expect(completionInputs.visual).toEqual([]);
    } finally {
      cleanup();
      original.setActiveDatabaseConnection(original.activeDatabaseConnection);
    }
  });

  it("isolates autocomplete suggestions across per-tab connections and rejects late cross-connection contamination", async () => {
    let resolveSlowConnA!: (val: {
      rows: Record<string, unknown>[];
      columns: string[];
      duration_ms: number;
    }) => void;

    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Conn A Tab",
          query: "from events | limit 100",
          isPinned: false,
          connection: "conn-a",
        },
      ],
      activeTabId: "tab-1",
      history: [],
      cachedAttributes: [],
      cachedAttributesByConnection: {},
      cachedAttributesRevision: null,
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
      tabExecution: {},
      tabVisualState: {},
    });

    mockUseCollectorSchema.mockReturnValue({ data: undefined });
    mockQueryLqlEvents
      .mockResolvedValueOnce({
        rows: [{ attrs: { conn_a_only: "v1" } }],
        columns: ["attrs"],
        duration_ms: 10,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlowConnA = resolve;
          }),
      )
      .mockResolvedValueOnce({
        rows: [{ attrs: { conn_b_only: "v2" } }],
        columns: ["attrs"],
        duration_ms: 8,
      });

    renderExplore();

    await waitFor(() => {
      expect(completionInputs.editor?.()).toEqual(["attrs.conn_a_only"]);
    });

    // Start a second slow query on Tab 1 (conn-a)
    fireEvent.click(screen.getByRole("button", { name: /run lql/i }));

    // Capture the conn-a getter before switching to Tab 2 (conn-b)
    const connAGetter = completionInputs.editor;
    let tab2Id = "";
    act(() => {
      tab2Id = useQueryStore
        .getState()
        .addTab("from events | limit 100", "Conn B Tab", { connection: "conn-b" });
      // Even synchronously before React re-renders, the previous conn-a getter must not leak
      expect(connAGetter?.()).toEqual([]);
    });

    // Tab 2 on conn-b must not suggest conn-a attributes
    expect(completionInputs.editor?.()).toEqual([]);

    // Execute Tab 2 on conn-b
    act(() => {
      void useQueryStore.getState().executeTabQuery(tab2Id, "from events | limit 100", "conn-b");
    });
    await waitFor(() => {
      expect(completionInputs.editor?.()).toEqual(["attrs.conn_b_only"]);
    });

    // Late conn-a response resolves while Tab 2 (conn-b) is active — must not contaminate conn-b
    await act(async () => {
      resolveSlowConnA({
        rows: [{ attrs: { conn_a_late: "late" } }],
        columns: ["attrs"],
        duration_ms: 95,
      });
      await Promise.resolve();
    });

    expect(completionInputs.editor?.()).toEqual(["attrs.conn_b_only"]);

    // Switching Tab 2's connection to conn-c without executing yet must not leak conn-b's loaded rows
    act(() => {
      useQueryStore.getState().updateActiveTabConnection("conn-c");
    });
    expect(completionInputs.editor?.()).toEqual([]);

    // Switching back to Tab 1 (conn-a) preserves conn-a suggestions (including the late Tab 1 result)
    act(() => {
      useQueryStore.getState().setActiveTabId("tab-1");
    });
    expect(completionInputs.editor?.()).toEqual(["attrs.conn_a_late", "attrs.conn_a_only"]);
  });

  it("pins and unpins facets via query store", async () => {
    renderExplore();
    await screen.findByRole("table");
    expect(useQueryStore.getState().pinnedFacets).not.toContain("route");

    const pinButtons = screen.getAllByTitle("Pin facet");
    fireEvent.click(pinButtons[0]);
    expect(useQueryStore.getState().pinnedFacets.length).toBeGreaterThan(DEFAULT_PINNED_FACETS.length);
  });

  it("opens docked inspector on row click, steps across rows, and filters from inspector fields", async () => {
    renderExplore();
    await screen.findByRole("table");

    // Clicking a row opens the docked inspector without a modal dialog
    const dataRows = screen.getAllByRole("row");
    fireEvent.click(dataRows[1]);
    expect(screen.getByTestId("docked-event-inspector")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 of 2")).toBeTruthy();

    // Step to next row
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    expect(screen.getByText("2 of 2")).toBeTruthy();

    // Filter on an overview field inside the inspector
    const inspector = screen.getByTestId("docked-event-inspector");
    const includeRouteBtn = inspector.querySelector('button[aria-label="Include route = /v1/invoices"]');
    expect(includeRouteBtn).toBeTruthy();
    fireEvent.click(includeRouteBtn!);
    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where route = "/v1/invoices" | limit 100',
    );
  });
});
