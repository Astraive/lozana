// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExplorePage from "@/pages/explore";
import { DEFAULT_PINNED_FACETS, useQueryStore } from "@/stores/query.store";
import { useAppStore } from "@/stores/app.store";
import { ApiError } from "@/lib/api/errors";
import { LQL_MARKER_OWNER } from "@/lib/lql/diagnostics";

const mockUseQueryEvents = vi.fn();
const mockCheckLqlQuery = vi.fn();
const mockListDatabaseConnections = vi.fn();
const mockSetModelMarkers = vi.fn();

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

vi.mock("@/lib/hooks", () => ({
  useQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: (...args: unknown[]) => mockListDatabaseConnections(...args),
  checkLqlQuery: (...args: unknown[]) => mockCheckLqlQuery(...args),
}));

vi.mock("@/lib/lql/setup", () => ({
  initializeLqlMonaco: vi.fn(),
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
    });

    useAppStore.setState({
      activeDatabaseConnection: "",
    });

    mockListDatabaseConnections.mockResolvedValue([
      { name: "analytics", backend: "clickhouse" },
    ]);

    mockUseQueryEvents.mockReturnValue({
      data: { columns: ["timestamp"], rows: [], duration_ms: 5 },
      isLoading: false,
      isFetching: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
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
});
