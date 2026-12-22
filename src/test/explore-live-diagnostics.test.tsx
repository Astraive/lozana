// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExplorePage from "@/pages/explore";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import { ApiError } from "@/lib/api/errors";
import { LQL_MARKER_OWNER } from "@/lib/lql/diagnostics";

const mockQueryLqlEvents = vi.fn();
const mockCheckLqlQuery = vi.fn();
const mockListDatabaseConnections = vi.fn();
const mockSetModelMarkers = vi.fn();
const mockValidateLqlWithWasm = vi.fn();

let currentModelValue = "";
let mountedOnce = false;

const mockModel = {
  getValue: () => currentModelValue,
};

const mockEditor = {
  getModel: () => mockModel,
  getValue: () => currentModelValue,
  setValue: (next: string) => {
    currentModelValue = next;
  },
  focus: vi.fn(),
  setSelection: vi.fn(),
  revealRangeInCenter: vi.fn(),
  onDidBlurEditorText: () => ({ dispose: vi.fn() }),
  addCommand: vi.fn(),
  getAction: vi.fn(),
};

const mockMonaco = {
  MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
  editor: {
    setModelMarkers: (...args: unknown[]) => mockSetModelMarkers(...args),
  },
  KeyMod: { CtrlCmd: 2048 },
  KeyCode: { Enter: 3 },
};

vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useCollectorSchema: () => ({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
    }),
  };
});

vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: (...args: unknown[]) => mockListDatabaseConnections(...args),
    queryLqlEvents: (...args: unknown[]) => mockQueryLqlEvents(...args),
    checkLqlQuery: (...args: unknown[]) => mockCheckLqlQuery(...args),
  };
});

vi.mock("@/lib/lql/setup", () => ({
  initializeLqlMonaco: vi.fn(),
}));

vi.mock("@/lib/lql/wasm-validator", () => ({
  validateLqlWithWasm: (...args: unknown[]) => mockValidateLqlWithWasm(...args),
}));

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
    if (!mountedOnce && onMount) {
      mountedOnce = true;
      currentModelValue = value ?? "";
      queueMicrotask(() => {
        onMount(mockEditor, mockMonaco);
      });
    }
    return (
      <textarea
        data-testid="monaco-editor-mock"
        defaultValue={value ?? ""}
        onChange={(e) => {
          currentModelValue = e.target.value;
          onChange?.(e.target.value);
        }}
      />
    );
  },
}));

function renderExplore(strictMode = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/explore"]}>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(strictMode ? <StrictMode>{page}</StrictMode> : page);
}

describe("ExplorePage live check diagnostic binding", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mountedOnce = false;
    currentModelValue = 'from events | where service == "api"';

    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Query 1",
          query: 'from events | where service == "api"',
          isPinned: false,
        },
      ],
      activeTabId: "tab-1",
      history: [],
      pinnedFacets: [...DEFAULT_PINNED_FACETS],
      tabExecution: {},
      tabVisualState: {},
    });

    useAppStore.setState({
      activeDatabaseConnection: "",
    });

    mockListDatabaseConnections.mockResolvedValue([
      { name: "analytics", backend: "clickhouse" },
    ]);
    mockValidateLqlWithWasm.mockResolvedValue(null);

    mockQueryLqlEvents.mockResolvedValue({
      columns: ["timestamp"],
      rows: [],
      duration_ms: 5,
      has_more: false,
      truncated: false,
      limit_applied: 1000,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not relabel previous same-tab diagnostics onto edited query text on a 503 busy response", async () => {
    const invalidDiag = {
      code: "LQL003",
      severity: "error",
      message: "unexpected token '=='",
      primary_span: { start: 28, end: 30 },
    };

    mockCheckLqlQuery
      .mockResolvedValueOnce({ ok: false, diagnostics: [invalidDiag] })
      .mockRejectedValueOnce(new ApiError("HTTP 503", 503, '{"error":"lql_compiler_busy"}'));

    renderExplore();

    // Flush mount microtask and 300ms debounce for the initial invalid query.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: 1 error");
    expect(screen.getByRole("alert", { name: "LQL Diagnostic Errors" })).toBeTruthy();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
      mockModel,
      LQL_MARKER_OWNER,
      expect.arrayContaining([
        expect.objectContaining({
          code: "LQL003",
          startLineNumber: 1,
          startColumn: 29,
          endColumn: 31,
        }),
      ]),
    );

    // Edit the query text in the same tab, then receive a 503 busy response.
    const editorInput = screen.getByTestId("monaco-editor-mock");
    fireEvent.change(editorInput, {
      target: { value: 'from events | where service = "api"' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(
      'from events | where service = "api"',
      expect.objectContaining({ connection: undefined }),
    );
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: busy");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(mockModel, LQL_MARKER_OWNER, []);
  });

  it("clears diagnostics and markers when switching database connections, including on a 503 busy response", async () => {
    const invalidDiag = {
      code: "LQL102",
      severity: "error",
      message: "unknown field 'custom_col'",
      primary_span: { start: 20, end: 30 },
    };

    mockCheckLqlQuery
      .mockResolvedValueOnce({ ok: false, diagnostics: [invalidDiag] })
      .mockRejectedValueOnce(new ApiError("HTTP 503", 503, '{"error":"lql_compiler_busy"}'));

    renderExplore();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: 1 error");
    expect(screen.getByRole("alert", { name: "LQL Diagnostic Errors" })).toBeTruthy();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
      mockModel,
      LQL_MARKER_OWNER,
      expect.arrayContaining([expect.objectContaining({ code: "LQL102" })]),
    );

    // Switch connection without changing the query text.
    const connectionSelect = screen.getByLabelText("Database connection");
    fireEvent.change(connectionSelect, { target: { value: "analytics" } });

    // Stale markers and diagnostics from the previous connection clear immediately.
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(mockModel, LQL_MARKER_OWNER, []);

    // Even when the new connection's live check returns 503 busy, old markers stay cleared.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(
      'from events | where service == "api"',
      expect.objectContaining({ connection: "analytics" }),
    );
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: busy");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(mockModel, LQL_MARKER_OWNER, []);
  });

  it("does not carry over stale diagnostics on 503 busy when the tab query changes in the store", async () => {
    const invalidDiag = {
      code: "LQL003",
      severity: "error",
      message: "unexpected token '=='",
      primary_span: { start: 28, end: 30 },
    };

    mockCheckLqlQuery
      .mockResolvedValueOnce({ ok: false, diagnostics: [invalidDiag] })
      .mockRejectedValueOnce(new ApiError("HTTP 503", 503, '{"error":"lql_compiler_busy"}'));

    renderExplore();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: 1 error");

    // Programmatically update the store query without firing editor onChange.
    act(() => {
      useQueryStore.getState().updateActiveTabQuery("from events | limit 50");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(
      "from events | limit 50",
      expect.objectContaining({ connection: undefined }),
    );
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: busy");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(mockModel, LQL_MARKER_OWNER, []);
  });

  it("reports that live validation is unavailable on an older collector but still lets users run a query", async () => {
    mockCheckLqlQuery
      .mockRejectedValueOnce(new ApiError("HTTP 404", 404, "404 page not found\n"))
      .mockRejectedValueOnce(new ApiError("HTTP 404", 404, "404 page not found\n"));

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: unavailable");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    const draft = "from events | take 7";
    fireEvent.change(screen.getByTestId("monaco-editor-mock"), { target: { value: draft } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    const ranDraft = () =>
      mockQueryLqlEvents.mock.calls.some(
        ([query]) => typeof query === "string" && query.includes("take 7"),
      );
    expect(ranDraft()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Run LQL" }));
    expect(ranDraft()).toBe(true);
  });

  it.each([
    [new ApiError("HTTP 401", 401, '{"error":"unauthorized"}'), "access denied"],
    [new ApiError("HTTP 403", 403, '{"error":"forbidden"}'), "access denied"],
    [new ApiError("HTTP 404", 404, '{"error":"collector_not_found"}'), "failed"],
    [new ApiError("HTTP 503", 503, '{"error":"upstream_unavailable"}'), "failed"],
    [new Error("network unavailable"), "failed"],
  ])("keeps failed live checks distinct from old collectors (%s)", async (error, status) => {
    mockCheckLqlQuery.mockRejectedValueOnce(error);

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(screen.getByTestId("live-check-status").textContent).toContain(`Live check: ${status}`);
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
  });

  it("rechecks the same query when the collector scope changes", async () => {
    mockCheckLqlQuery
      .mockRejectedValueOnce(new ApiError("HTTP 404", 404, "404 page not found\n"))
      .mockResolvedValueOnce({ ok: true, diagnostics: [] });

    const originalQuery = useQueryStore.getState().getActiveQuery();
    const originalEnvironment = useAppStore.getState().activeEnvironment;
    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: unavailable");

    act(() => {
      useAppStore.getState().setActiveEnvironment(originalEnvironment === "staging" ? "production" : "staging");
    });
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: checking");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(originalQuery, expect.objectContaining({ connection: undefined }));
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
  });

  it("discards an older scope response even when the request resolves after cancellation", async () => {
    let resolveOld!: (value: unknown) => void;
    mockCheckLqlQuery
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ ok: true, diagnostics: [] });

    const originalEnvironment = useAppStore.getState().activeEnvironment;
    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    const oldSignal = mockCheckLqlQuery.mock.calls[0][1].signal as AbortSignal;

    act(() => {
      useAppStore.getState().setActiveEnvironment(originalEnvironment === "staging" ? "production" : "staging");
    });
    expect(oldSignal.aborted).toBe(true);
    await act(async () => {
      resolveOld({ ok: false, diagnostics: [{ message: "old scope only" }] });
      await Promise.resolve();
    });
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: checking");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
  });

  it("checks the unpersisted editor draft when the collector scope changes", async () => {
    mockCheckLqlQuery
      .mockResolvedValueOnce({ ok: true, diagnostics: [] })
      .mockResolvedValueOnce({ ok: true, diagnostics: [] });

    const persisted = useQueryStore.getState().getActiveQuery();
    const originalEnvironment = useAppStore.getState().activeEnvironment;
    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    const draft = "from events | take 7";
    fireEvent.change(screen.getByTestId("monaco-editor-mock"), { target: { value: draft } });
    act(() => {
      useAppStore.getState().setActiveEnvironment(originalEnvironment === "staging" ? "production" : "staging");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(useQueryStore.getState().getActiveQuery()).toBe(persisted);
    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(draft, expect.objectContaining({ connection: undefined }));
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
  });

  it("checks the initial draft once after Strict Mode replays mounting effects", async () => {
    mockCheckLqlQuery.mockResolvedValueOnce({ ok: true, diagnostics: [] });

    renderExplore(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
  });

  it("preserves active live diagnostic markers when clicking Run LQL on the same invalid query", async () => {
    const invalidDiag = {
      code: "LQL003",
      severity: "error",
      message: "unexpected token '=='",
      primary_span: { start: 28, end: 30 },
    };
    mockCheckLqlQuery.mockResolvedValueOnce({ ok: false, diagnostics: [invalidDiag] });

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
      mockModel,
      LQL_MARKER_OWNER,
      expect.arrayContaining([expect.objectContaining({ code: "LQL003" })]),
    );

    mockSetModelMarkers.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Run LQL" }));

    expect(mockSetModelMarkers).not.toHaveBeenCalledWith(mockModel, LQL_MARKER_OWNER, []);
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: 1 error");
  });

  it("renders Live check: error when /lql/check returns ok: false with no diagnostics", async () => {
    mockCheckLqlQuery.mockResolvedValueOnce({ ok: false, diagnostics: [] });

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: error");
  });

  it("discards a late /lql/check response after switching tabs", async () => {
    useQueryStore.setState({
      tabs: [
        {
          id: "tab-1",
          title: "Query 1",
          query: 'from events | where service == "api"',
          isPinned: false,
        },
        {
          id: "tab-2",
          title: "Query 2",
          query: "from events | limit 10",
          isPinned: false,
        },
      ],
      activeTabId: "tab-1",
    });

    let resolveTab1!: (value: unknown) => void;
    mockCheckLqlQuery
      .mockReturnValueOnce(new Promise((resolve) => { resolveTab1 = resolve; }))
      .mockResolvedValueOnce({ ok: true, diagnostics: [] });

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    const tab1Signal = mockCheckLqlQuery.mock.calls[0][1].signal as AbortSignal;

    act(() => {
      useQueryStore.getState().setActiveTabId("tab-2");
    });
    expect(tab1Signal.aborted).toBe(true);

    await act(async () => {
      resolveTab1({
        ok: false,
        diagnostics: [
          {
            code: "LQL003",
            severity: "error",
            message: "tab-1 only error",
            primary_span: { start: 28, end: 30 },
          },
        ],
      });
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: checking");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(
      "from events | limit 10",
      expect.objectContaining({ connection: undefined }),
    );
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
  });

  it("discards a late /lql/check response after switching database connections", async () => {
    let resolvePrimary!: (value: unknown) => void;
    mockCheckLqlQuery
      .mockReturnValueOnce(new Promise((resolve) => { resolvePrimary = resolve; }))
      .mockResolvedValueOnce({ ok: true, diagnostics: [] });

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    const primarySignal = mockCheckLqlQuery.mock.calls[0][1].signal as AbortSignal;

    fireEvent.change(screen.getByLabelText("Database connection"), {
      target: { value: "analytics" },
    });
    expect(primarySignal.aborted).toBe(true);

    await act(async () => {
      resolvePrimary({
        ok: false,
        diagnostics: [
          {
            code: "LQL102",
            severity: "error",
            message: "primary-only schema error",
            primary_span: { start: 20, end: 27 },
          },
        ],
      });
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: checking");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(mockCheckLqlQuery).toHaveBeenCalledTimes(2);
    expect(mockCheckLqlQuery).toHaveBeenLastCalledWith(
      'from events | where service == "api"',
      expect.objectContaining({ connection: "analytics" }),
    );
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: valid");
    expect(screen.queryByRole("alert", { name: "LQL Diagnostic Errors" })).toBeNull();
  });

  it("preserves WASM diagnostics when /lql/check is unavailable and across database connection switches", async () => {
    const wasmDiag = {
      code: "LQL003",
      severity: "error",
      message: "unexpected token '=='",
      primary_span: { start: 28, end: 30 },
    };
    mockValidateLqlWithWasm.mockResolvedValue([wasmDiag]);
    mockCheckLqlQuery
      .mockRejectedValueOnce(new ApiError("HTTP 404", 404, "404 page not found\n"))
      .mockRejectedValueOnce(new ApiError("HTTP 404", 404, "404 page not found\n"));

    renderExplore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: unavailable");
    expect(screen.getByTestId("lql-diagnostic-summary").textContent).toContain("1 error");
    expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
      mockModel,
      LQL_MARKER_OWNER,
      expect.arrayContaining([
        expect.objectContaining({
          code: "LQL003",
          startLineNumber: 1,
          startColumn: 29,
          endColumn: 31,
        }),
      ]),
    );

    mockSetModelMarkers.mockClear();
    fireEvent.change(screen.getByLabelText("Database connection"), {
      target: { value: "analytics" },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    // Switching connections must not wipe valid WASM syntax diagnostics.
    expect(mockSetModelMarkers).not.toHaveBeenCalledWith(mockModel, LQL_MARKER_OWNER, []);
    expect(screen.getByTestId("lql-diagnostic-summary").textContent).toContain("1 error");
    expect(screen.getByTestId("live-check-status").textContent).toContain("Live check: unavailable");
  });
});
