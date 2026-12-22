// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DashboardVariable } from "@/types/dashboard";

const mocks = vi.hoisted(() => ({
  queryLqlEvents: vi.fn(),
  listDatabaseConnections: vi.fn(),
  testDatabaseConnection: vi.fn(),
  reconstructIncident: vi.fn(),
  getIncidentGraph: vi.fn(),
  getIncidentsList: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@/lib/api/events", () => ({
  queryLqlEvents: mocks.queryLqlEvents,
  listDatabaseConnections: mocks.listDatabaseConnections,
  testDatabaseConnection: mocks.testDatabaseConnection,
  checkLqlQuery: vi.fn().mockResolvedValue({ ok: true, diagnostics: [] }),
}));

vi.mock("@/lib/api/cortex", () => ({
  reconstructIncident: mocks.reconstructIncident,
  getIncidentGraph: mocks.getIncidentGraph,
  getIncidentsList: mocks.getIncidentsList,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/components/live/LiveTailView", () => ({
  LiveTailView: () => <div>Mock live tail</div>,
}));

vi.mock("@/components/cortex/IncidentWorkbench", () => ({
  IncidentWorkbench: () => <div data-testid="incident-workbench" />,
}));

vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="monaco-editor" />,
}));

vi.mock("@/components/layout/theme-provider", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));

import { VariableBar } from "@/components/dashboard/VariableBar";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useAppStore } from "@/stores/app.store";
import CollectorPage from "@/pages/collector";
import SettingsPage from "@/pages/settings";
import ExplorePage from "@/pages/explore";
import IncidentsPage from "@/pages/incidents";

function createPendingAbortable<T>() {
  let capturedSignal: AbortSignal | undefined;
  const mockImpl = (signal?: AbortSignal) => {
    capturedSignal = signal;
    return new Promise<T>((_resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true }
      );
    });
  };
  return {
    mockImpl,
    getSignal: () => capturedSignal,
  };
}

describe("VariableBar debounced textbox input and option abort", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    useDashboardStore.setState({
      variableValues: { service: "" },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  const textboxVar: DashboardVariable = {
    id: "v-service",
    name: "service",
    label: "Service",
    type: "textbox",
    defaultValue: "",
  };

  it("debounces 10 rapid keystrokes into a single setVariableValue update", () => {
    vi.useFakeTimers();
    const setVariableValueSpy = vi.fn((name: string, value: string) => {
      useDashboardStore.setState((s) => ({
        variableValues: { ...s.variableValues, [name]: value },
      }));
    });
    useDashboardStore.setState({ setVariableValue: setVariableValueSpy });

    render(<VariableBar variables={[textboxVar]} />);
    const input = screen.getByPlaceholderText("value...") as HTMLInputElement;

    const chars = "abcdefghij";
    let typed = "";
    for (const ch of chars) {
      typed += ch;
      fireEvent.change(input, { target: { value: typed } });
      vi.advanceTimersByTime(30);
    }

    expect(input.value).toBe("abcdefghij");
    expect(setVariableValueSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(setVariableValueSpy).toHaveBeenCalledTimes(1);
    expect(setVariableValueSpy).toHaveBeenCalledWith("service", "abcdefghij");
  });

  it("commits immediately on Enter without firing again after debounce or blur", () => {
    vi.useFakeTimers();
    const setVariableValueSpy = vi.fn((name: string, value: string) => {
      useDashboardStore.setState((s) => ({
        variableValues: { ...s.variableValues, [name]: value },
      }));
    });
    useDashboardStore.setState({ setVariableValue: setVariableValueSpy });

    render(<VariableBar variables={[textboxVar]} />);
    const input = screen.getByPlaceholderText("value...") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "checkout" } });
    expect(setVariableValueSpy).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(setVariableValueSpy).toHaveBeenCalledTimes(1);
    expect(setVariableValueSpy).toHaveBeenCalledWith("service", "checkout");

    fireEvent.blur(input);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(setVariableValueSpy).toHaveBeenCalledTimes(1);
  });

  it("commits immediately on blur and syncs local draft when store resets externally", () => {
    vi.useFakeTimers();
    const setVariableValueSpy = vi.fn((name: string, value: string) => {
      useDashboardStore.setState((s) => ({
        variableValues: { ...s.variableValues, [name]: value },
      }));
    });
    useDashboardStore.setState({ setVariableValue: setVariableValueSpy });

    render(<VariableBar variables={[textboxVar]} />);
    const input = screen.getByPlaceholderText("value...") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "billing" } });
    fireEvent.blur(input);
    expect(setVariableValueSpy).toHaveBeenCalledTimes(1);
    expect(setVariableValueSpy).toHaveBeenCalledWith("service", "billing");

    // Start typing a new draft, then externally reset the store value before debounce fires.
    fireEvent.change(input, { target: { value: "pending-edit" } });
    expect(input.value).toBe("pending-edit");

    act(() => {
      useDashboardStore.setState({ variableValues: { service: "reset-value" } });
    });

    expect(input.value).toBe("reset-value");
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(setVariableValueSpy).toHaveBeenCalledTimes(1);
  });

  it("aborts in-flight query variable option requests on unmount without showing alerts", async () => {
    const pending = createPendingAbortable<{ rows: Record<string, unknown>[] }>();
    mocks.queryLqlEvents.mockImplementation(
      (_query: string, _params: unknown, _limit: number, _conn: unknown, signal?: AbortSignal) =>
        pending.mockImpl(signal)
    );

    const queryVar: DashboardVariable = {
      id: "v-env",
      name: "env",
      type: "query",
      query: "from events | distinct environment",
    };

    const { unmount } = render(<VariableBar variables={[queryVar]} />);
    await waitFor(() => expect(mocks.queryLqlEvents).toHaveBeenCalledTimes(1));
    expect(pending.getSignal()?.aborted).toBe(false);

    unmount();
    expect(pending.getSignal()?.aborted).toBe(true);
    await Promise.resolve();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Pages abort in-flight requests on unmount without error banners or toasts", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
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
  });

  afterEach(() => {
    cleanup();
  });

  it("CollectorPage aborts listDatabaseConnections on unmount", async () => {
    const pending = createPendingAbortable<unknown[]>();
    mocks.listDatabaseConnections.mockImplementation((signal?: AbortSignal) =>
      pending.mockImpl(signal)
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <CollectorPage />
      </QueryClientProvider>
    );

    await waitFor(() => expect(mocks.listDatabaseConnections).toHaveBeenCalledTimes(1));
    expect(pending.getSignal()?.aborted).toBe(false);

    unmount();
    expect(pending.getSignal()?.aborted).toBe(true);
    await Promise.resolve();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("SettingsPage aborts listDatabaseConnections on unmount", async () => {
    const pending = createPendingAbortable<unknown[]>();
    mocks.listDatabaseConnections.mockImplementation((signal?: AbortSignal) =>
      pending.mockImpl(signal)
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={["/settings"]}>
        <SettingsPage />
      </MemoryRouter>
    );
    await waitFor(() => expect(mocks.listDatabaseConnections).toHaveBeenCalledTimes(1));
    expect(pending.getSignal()?.aborted).toBe(false);

    unmount();
    expect(pending.getSignal()?.aborted).toBe(true);
    await Promise.resolve();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("ExplorePage aborts listDatabaseConnections on unmount", async () => {
    const pending = createPendingAbortable<unknown[]>();
    mocks.listDatabaseConnections.mockImplementation((signal?: AbortSignal) =>
      pending.mockImpl(signal)
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/explore"]}>
          <Routes>
            <Route path="/explore" element={<ExplorePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => expect(mocks.listDatabaseConnections).toHaveBeenCalledTimes(1));
    expect(pending.getSignal()?.aborted).toBe(false);

    unmount();
    expect(pending.getSignal()?.aborted).toBe(true);
    await Promise.resolve();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("IncidentsPage aborts reconstructIncident and getIncidentGraph on unmount without error toast", async () => {
    const recPending = createPendingAbortable<unknown>();
    const graphPending = createPendingAbortable<unknown>();
    const listPending = createPendingAbortable<{ incidents: unknown[]; total: number }>();
    mocks.reconstructIncident.mockImplementation(
      (_id: string, _mode: string, signal?: AbortSignal) => recPending.mockImpl(signal)
    );
    mocks.getIncidentGraph.mockImplementation(
      (_id: string, _depth: number, signal?: AbortSignal) => graphPending.mockImpl(signal)
    );
    mocks.getIncidentsList.mockImplementation(
      (_opts: unknown, signal?: AbortSignal) => listPending.mockImpl(signal)
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={["/incidents?incident_id=INC-99"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(mocks.reconstructIncident).toHaveBeenCalledTimes(1));
    expect(mocks.getIncidentGraph).toHaveBeenCalledTimes(1);
    expect(recPending.getSignal()?.aborted).toBe(false);
    expect(graphPending.getSignal()?.aborted).toBe(false);

    unmount();
    expect(recPending.getSignal()?.aborted).toBe(true);
    expect(graphPending.getSignal()?.aborted).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
