// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as MonacoType from "monaco-editor";

const {
  registerLqlLanguageMock,
  registerLqlCompletionProviderMock,
  lastMonacoProps,
} = vi.hoisted(() => ({
  registerLqlLanguageMock: vi.fn(),
  registerLqlCompletionProviderMock: vi.fn(),
  lastMonacoProps: {
    current: null as null | {
      language?: string;
      theme?: string;
      value?: string;
    },
  },
}));

vi.mock("@/lib/lql/monaco-lql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lql/monaco-lql")>();
  return {
    ...actual,
    LQL_LANGUAGE_ID: "lql",
    registerLqlLanguage: registerLqlLanguageMock,
  };
});

vi.mock("@/lib/lql/completion-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lql/completion-provider")>();
  return {
    ...actual,
    registerLqlCompletionProvider: registerLqlCompletionProviderMock,
  };
});

vi.mock("@monaco-editor/react", () => ({
  default: function MockMonacoEditor({
    value,
    onChange,
    language,
    theme,
    beforeMount,
    onMount,
  }: {
    value?: string;
    onChange?: (val: string) => void;
    language?: string;
    theme?: string;
    beforeMount?: (monaco: typeof MonacoType) => void;
    onMount?: (
      editor: MonacoType.editor.IStandaloneCodeEditor,
      monaco: typeof MonacoType
    ) => void;
  }) {
    lastMonacoProps.current = { language, theme, value };

    useEffect(() => {
      const fakeMonaco = {
        KeyMod: { CtrlCmd: 2048 },
        KeyCode: { Enter: 3 },
        editor: {
          setModelMarkers: vi.fn(),
        },
      } as unknown as typeof MonacoType;
      const fakeEditor = {
        addCommand: vi.fn(),
        setValue: vi.fn(),
        getModel: vi.fn(() => ({
          getValue: vi.fn(() => value ?? ""),
        })),
      } as unknown as MonacoType.editor.IStandaloneCodeEditor;

      beforeMount?.(fakeMonaco);
      onMount?.(fakeEditor, fakeMonaco);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
      <textarea
        data-testid="monaco-lql-editor"
        data-language={language}
        data-theme={theme}
        value={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/hooks", () => ({
  useCollectorSchema: () => ({
    data: undefined,
    isLoading: false,
    isSuccess: false,
    isError: false,
    error: null,
  }),
  useQueryEvents: () => ({
    data: { rows: [], columns: [], duration_ms: 0 },
    isLoading: false,
    isSuccess: false,
    isError: false,
    error: null,
  }),
  useInfiniteQueryEvents: () => ({
    data: { pages: [{ rows: [], columns: [], duration_ms: 0, has_more: false, truncated: false, next_cursor: "" }], pageParams: [""] },
    isLoading: false,
    isFetching: false,
    isSuccess: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}));

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () => Promise.resolve([]),
  queryLqlEvents: () => Promise.resolve({ columns: [], rows: [], duration_ms: 0 }),
}));

import QueriesPage from "@/pages/queries";
import ExplorePage from "@/pages/explore";
import { LqlEditor } from "@/components/lql/LqlEditor";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { useQueryStore } from "@/stores/query.store";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import { useDashboardStore } from "@/stores/dashboard.store";

const initialQueryState = {
  tabs: [{ id: "tab-1", title: "Error Triage", query: 'from events | where level = "error"' }],
  activeTabId: "tab-1",
  history: [],
  savedQueries: [],
};

const initialDashboardState = useDashboardStore.getState();

describe("Saved Queries decoupling and shared Monaco dialog", () => {
  beforeEach(() => {
    registerLqlLanguageMock.mockClear();
    registerLqlCompletionProviderMock.mockClear();
    lastMonacoProps.current = null;
    useQueryStore.setState(initialQueryState);
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
    localStorage.removeItem("lozana-theme");
  });

  afterEach(() => {
    cleanup();
    useQueryStore.setState(initialQueryState);
    useSavedQueriesStore.setState({ queries: [] });
    useDashboardStore.setState(initialDashboardState, true);
    localStorage.removeItem("lozana-theme");
  });

  it("registers LQL language & completion provider on mount and matches app theme", () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn(() => ({
        matches: true,
        media: "(prefers-color-scheme: dark)",
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      localStorage.setItem("lozana-theme", "light");
      const { unmount } = render(
        <ThemeProvider>
          <LqlEditor value="from events" onChange={() => {}} />
        </ThemeProvider>
      );

      expect(registerLqlLanguageMock).toHaveBeenCalled();
      expect(registerLqlCompletionProviderMock).toHaveBeenCalled();
      expect(screen.getByTestId("monaco-lql-editor").getAttribute("data-language")).toBe("lql");
      expect(screen.getByTestId("monaco-lql-editor").getAttribute("data-theme")).toBe("lozana-light");

      unmount();
      localStorage.setItem("lozana-theme", "dark");
      render(
        <ThemeProvider>
          <LqlEditor value="from events" onChange={() => {}} />
        </ThemeProvider>
      );
      expect(screen.getByTestId("monaco-lql-editor").getAttribute("data-theme")).toBe("lozana-dark");
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("creates, edits, and deletes saved queries on /queries without mutating dashboards", () => {
    const dashboardsBefore = JSON.stringify(useDashboardStore.getState().dashboards);

    render(
      <MemoryRouter>
        <QueriesPage />
      </MemoryRouter>
    );

    // Create
    fireEvent.click(screen.getAllByRole("button", { name: /save query/i })[0]);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("monaco-lql-editor")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/query name/i), {
      target: { value: "Critical Errors" },
    });
    fireEvent.change(screen.getByLabelText(/description/i), {
      target: { value: "Fatal and error events" },
    });
    fireEvent.change(screen.getByTestId("monaco-lql-editor"), {
      target: { value: 'from events | where level = "error"' },
    });

    const submitButtons = screen.getAllByRole("button", { name: /save query/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    expect(screen.getByText("Critical Errors")).toBeTruthy();
    expect(screen.getByText("Fatal and error events")).toBeTruthy();

    // Run link preserves /explore?q=...
    const runLink = screen.getByRole("link", { name: /run/i });
    expect(runLink.getAttribute("href")).toBe(
      `/explore?q=${encodeURIComponent('from events | where level = "error"')}`
    );

    // Edit
    fireEvent.click(screen.getByRole("button", { name: /edit critical errors/i }));
    fireEvent.change(screen.getByLabelText(/query name/i), {
      target: { value: "Critical Errors Updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(useSavedQueriesStore.getState().queries[0].name).toBe("Critical Errors Updated");
    expect(screen.getByText("Critical Errors Updated")).toBeTruthy();

    // Delete (requires confirmation)
    fireEvent.click(screen.getByRole("button", { name: /delete critical errors updated/i }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    expect(useSavedQueriesStore.getState().queries).toHaveLength(0);

    // Dashboards and panels remain completely untouched
    expect(JSON.stringify(useDashboardStore.getState().dashboards)).toBe(dashboardsBefore);
  });

  it("keeps the Saved Queries list unchanged when switching activeDashboardId", () => {
    useSavedQueriesStore.getState().addQuery({
      name: "P95 Latency",
      query: "from events | summarize p95(duration_ms)",
    });

    render(
      <MemoryRouter>
        <QueriesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("P95 Latency")).toBeTruthy();

    const otherDashboardId = useDashboardStore.getState().addDashboard({
      title: "Secondary Dashboard",
      panels: [],
    });
    useDashboardStore.getState().setActiveDashboardId(otherDashboardId);

    expect(screen.getByText("P95 Latency")).toBeTruthy();
    expect(useSavedQueriesStore.getState().queries).toHaveLength(1);
  });

  it("saves the active Explore tab query via SaveQueryDialog without touching dashboards", () => {
    const dashboardsBefore = JSON.stringify(useDashboardStore.getState().dashboards);

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/explore"]}>
          <ExplorePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /save query/i }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    const nameInput = screen.getByLabelText(/query name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Error Triage" } });

    const editors = screen.getAllByTestId("monaco-lql-editor") as HTMLTextAreaElement[];
    const dialogEditor = editors[editors.length - 1];
    expect(dialogEditor.value).toBe('from events | where level = "error"');

    const submitButtons = screen.getAllByRole("button", { name: /save query/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    const saved = useSavedQueriesStore.getState().queries;
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("Error Triage");
    expect(saved[0].query).toBe('from events | where level = "error"');
    expect(JSON.stringify(useDashboardStore.getState().dashboards)).toBe(dashboardsBefore);
  });
});
