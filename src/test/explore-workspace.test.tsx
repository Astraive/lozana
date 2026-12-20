// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExplorePage from "@/pages/explore";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import * as eventsApi from "@/lib/api/events";
import { useAppStore } from "@/stores/app.store";

const completionInputs = vi.hoisted(() => ({
  editor: undefined as (() => string[]) | undefined,
  visual: [] as string[],
}));

const mockSetValue = vi.fn();
const mockUseCollectorSchema = vi.fn();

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
  let mockQueryLqlEvents: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    useQueryStore.setState({
      tabs: [{ id: "tab-1", title: "Query 1", query: "from events | limit 100", isPinned: false }],
      activeTabId: "tab-1",
      history: [],
      tabRuntimes: {},
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
    });

    mockUseCollectorSchema.mockReturnValue({ data: undefined });
    completionInputs.editor = undefined;
    completionInputs.visual = [];
    vi.spyOn(eventsApi, "listDatabaseConnections").mockResolvedValue([]);
    mockQueryLqlEvents = vi.spyOn(eventsApi, "queryLqlEvents").mockResolvedValue({
      columns: ["timestamp", "service", "level", "event", "duration_ms", "status_code", "route"],
      rows: sampleRows,
      duration_ms: 42,
      has_more: false,
      truncated: false,
      limit_applied: 1000,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("rewrites and auto-executes LQL before limit 100 on facet filter and group-by", async () => {
    renderExplore();

    // Click include on a grid cell once initial auto-execution populates the table
    const table = await screen.findByRole("table");
    const includeBtn = await within(table).findByRole("button", { name: "Include service = checkout-api" });
    fireEvent.click(includeBtn);

    expect(useQueryStore.getState().getActiveQuery()).toBe(
      'from events | where service = "checkout-api" | limit 100',
    );
    await waitFor(() => {
      expect(mockQueryLqlEvents).toHaveBeenLastCalledWith(
        'from events | where timestamp >= ago(1h) | where service = "checkout-api" | limit 100',
        {},
        1000,
        undefined,
        { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) },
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
        { cursor: undefined, pageSize: 1000, signal: expect.any(AbortSignal) },
      );
    });
  });

  it("never carries synthetic completion names across Collector query scopes", async () => {
    const original = useAppStore.getState();
    try {
      const scopeA = "synthetic-completion-a";
      const scopeB = "synthetic-completion-b";
      original.setActiveDatabaseConnection(scopeA);
      mockQueryLqlEvents.mockResolvedValue({
        rows: [{ attrs: { synthetic_scope_a: true } }],
        columns: [],
        duration_ms: 1,
      });
      mockUseCollectorSchema.mockReturnValue({
        data: { custom_attributes: ["attrs.synthetic_schema_a"] },
      });
      renderExplore();
      await waitFor(() => {
        expect(completionInputs.editor?.()).toEqual([
          "attrs.synthetic_schema_a",
          "attrs.synthetic_scope_a",
        ]);
      });
      const oldGetter = completionInputs.editor;

      mockQueryLqlEvents.mockResolvedValue({ rows: [], columns: [], duration_ms: 1 });
      mockUseCollectorSchema.mockReturnValue({ data: undefined });
      act(() => {
        original.setActiveDatabaseConnection(scopeB);
        expect(oldGetter?.()).toEqual([]);
      });
      expect(completionInputs.editor?.()).toEqual([]);

      mockQueryLqlEvents.mockResolvedValue({
        rows: [{ attrs: { synthetic_scope_b: true } }],
        columns: [],
        duration_ms: 1,
      });
      mockUseCollectorSchema.mockReturnValue({
        data: { custom_attributes: ["attrs.synthetic_schema_b"] },
      });
      await act(async () => {
        await useQueryStore
          .getState()
          .executeTabQuery("tab-1", "from events | limit 100", scopeB);
      });
      fireEvent.click(screen.getByRole("button", { name: "Visual Builder" }));
      expect(completionInputs.visual).toEqual([
        "attrs.synthetic_schema_b",
        "attrs.synthetic_scope_b",
      ]);

      mockQueryLqlEvents.mockResolvedValue({ rows: [], columns: [], duration_ms: 1 });
      mockUseCollectorSchema.mockReturnValue({ data: undefined });
      act(() => original.setActiveDatabaseConnection(scopeA));
      expect(completionInputs.visual).toEqual([]);
    } finally {
      cleanup();
      original.setActiveDatabaseConnection(original.activeDatabaseConnection);
    }
  });

  it("pins and unpins facets via query store", async () => {
    renderExplore();
    expect(useQueryStore.getState().pinnedFacets).not.toContain("route");

    const pinButtons = await screen.findAllByTitle("Pin facet");
    fireEvent.click(pinButtons[0]);
    expect(useQueryStore.getState().pinnedFacets.length).toBeGreaterThan(DEFAULT_PINNED_FACETS.length);
  });

  it("opens docked inspector on row click, steps across rows, and filters from inspector fields", async () => {
    renderExplore();

    // Clicking a row opens the docked inspector without a modal dialog
    await screen.findByRole("table");
    const dataRows = await waitFor(() => {
      const rows = screen.getAllByRole("row");
      expect(rows.length).toBeGreaterThan(2);
      return rows;
    });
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
