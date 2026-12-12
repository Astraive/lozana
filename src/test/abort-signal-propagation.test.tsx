// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { postJSON, postCortexJSON } from "@/lib/api/client";
import {
  queryLqlEvents,
  listDatabaseConnections,
  testDatabaseConnection,
  queryDatabase,
  getTraceEvents,
  getServiceEvents,
  getErrorEvents,
  getEventById,
  getRecentEvents,
  getEventsOverTime,
  getTopServices,
  getTopErrors,
  getDistinctServices,
  getDistinctEnvironments,
} from "@/lib/api/events";
import {
  getCollectorHealth,
  getCollectorVersion,
  getCollectorReady,
  getCollectorSchema,
  getCollectorSinks,
} from "@/lib/api/collector";
import {
  reconstructIncident,
  getServiceGraph,
  getIncidentGraph,
  submitRemediationFeedback,
  submitIncidentFeedback,
  getIncidentsList,
} from "@/lib/api/cortex";
import {
  useQueryEvents,
  useRecentEvents,
  useEventsOverTime,
  useTopServices,
  useTopErrors,
  useErrorEvents,
  useEventById,
  useTraceEvents,
  useCollectorHealth,
  useCollectorVersion,
  useDistinctServices,
  useIncidentsList,
  useServiceGraph,
  useLqlQuery,
} from "@/lib/hooks";
import { queryClient } from "@/lib/query-client";
import { useAppStore } from "@/stores/app.store";

function createAbortAwareFetch() {
  const signals: AbortSignal[] = [];
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
    const signal = init?.signal as AbortSignal | undefined;
    if (signal) signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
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
  });
  return { fetchMock, signals };
}

describe("AbortSignal propagation through postJSON and postCortexJSON", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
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

  it.each([
    ["postJSON", postJSON],
    ["postCortexJSON", postCortexJSON],
  ] as const)(
    "%s aborts underlying fetch and clears timeout when given an already-aborted signal",
    async (_name, postFn) => {
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
      const { fetchMock, signals } = createAbortAwareFetch();
      const controller = new AbortController();
      controller.abort();

      await expect(
        postFn("/test", { hello: "world" }, { signal: controller.signal, method: "GET", body: "ignored" })
      ).rejects.toMatchObject({ name: "AbortError" });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const init = fetchMock.mock.calls[0]?.[1];
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(JSON.stringify({ hello: "world" }));
      expect(signals[0]?.aborted).toBe(true);
      expect(clearTimeoutSpy).toHaveBeenCalled();
    }
  );

  it.each([
    ["postJSON", postJSON],
    ["postCortexJSON", postCortexJSON],
  ] as const)(
    "%s aborts in-flight fetch, clears timeout, and removes listener when aborted later",
    async (_name, postFn) => {
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
      const { signals } = createAbortAwareFetch();
      const controller = new AbortController();
      const addSpy = vi.spyOn(controller.signal, "addEventListener");
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

      const pending = postFn("/test", { ok: true }, { signal: controller.signal });
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(false);

      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });

      expect(signals[0]?.aborted).toBe(true);
      expect(clearTimeoutSpy).toHaveBeenCalled();
      const abortListener = addSpy.mock.calls.find(([event]) => event === "abort")?.[1];
      expect(abortListener).toBeDefined();
      expect(removeSpy).toHaveBeenCalledWith("abort", abortListener);
    }
  );
});

describe("API wrappers forward AbortSignal", () => {
  beforeEach(() => {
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
  });

  const wrapperCases: Array<[string, (signal: AbortSignal) => Promise<unknown>]> = [
    ["queryLqlEvents", (signal) => queryLqlEvents("from events | take 1", {}, 10, undefined, signal)],
    ["listDatabaseConnections", (signal) => listDatabaseConnections(signal)],
    ["testDatabaseConnection", (signal) => testDatabaseConnection("primary", signal)],
    ["queryDatabase", (signal) => queryDatabase("from events | take 1", {}, 10, "primary", signal)],
    ["getTraceEvents", (signal) => getTraceEvents("trace-1", signal)],
    ["getServiceEvents", (signal) => getServiceEvents("api", 10, signal)],
    ["getErrorEvents", (signal) => getErrorEvents(10, signal)],
    ["getEventById", (signal) => getEventById("evt-1", signal)],
    ["getRecentEvents", (signal) => getRecentEvents(10, signal)],
    ["getEventsOverTime", (signal) => getEventsOverTime(5, 24, signal)],
    ["getTopServices", (signal) => getTopServices(10, signal)],
    ["getTopErrors", (signal) => getTopErrors(10, signal)],
    ["getDistinctServices", (signal) => getDistinctServices(signal)],
    ["getDistinctEnvironments", (signal) => getDistinctEnvironments(signal)],
    ["getCollectorHealth", (signal) => getCollectorHealth(signal)],
    ["getCollectorVersion", (signal) => getCollectorVersion(signal)],
    ["getCollectorReady", (signal) => getCollectorReady(signal)],
    ["getCollectorSchema", (signal) => getCollectorSchema(signal)],
    ["getCollectorSinks", (signal) => getCollectorSinks(signal)],
    ["reconstructIncident", (signal) => reconstructIncident("inc-1", "fast", signal)],
    ["getServiceGraph", (signal) => getServiceGraph("api", 2, signal)],
    ["getIncidentGraph", (signal) => getIncidentGraph("inc-1", 2, signal)],
    [
      "submitRemediationFeedback",
      (signal) =>
        submitRemediationFeedback(
          { remediation_id: "rem-1", incident_id: "inc-1", vote: "helpful" },
          signal
        ),
    ],
    [
      "submitIncidentFeedback",
      (signal) =>
        submitIncidentFeedback(
          { incident_id: "inc-1", accurate: true },
          signal
        ),
    ],
    ["getIncidentsList", (signal) => getIncidentsList(10, signal)],
  ];

  it.each(wrapperCases)("%s aborts its underlying fetch when caller signal aborts", async (_name, invoke) => {
    const { signals } = createAbortAwareFetch();
    const controller = new AbortController();

    const pending = invoke(controller.signal);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe("TanStack Query hooks and scope switch cancellation", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.restoreAllMocks();
    queryClient.clear();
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
    queryClient.clear();
  });

  function renderWithClient(ui: ReactNode, client = queryClient) {
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  }

  const hookCases: Array<[string, () => void]> = [
    ["useQueryEvents", () => { useQueryEvents("from events | take 1"); }],
    ["useRecentEvents", () => { useRecentEvents(10); }],
    ["useEventsOverTime", () => { useEventsOverTime(5, 1); }],
    ["useTopServices", () => { useTopServices(5); }],
    ["useTopErrors", () => { useTopErrors(5); }],
    ["useErrorEvents", () => { useErrorEvents(10); }],
    ["useEventById", () => { useEventById("evt-123"); }],
    ["useTraceEvents", () => { useTraceEvents("trace-123"); }],
    ["useCollectorHealth", () => { useCollectorHealth(); }],
    ["useCollectorVersion", () => { useCollectorVersion(); }],
    ["useDistinctServices", () => { useDistinctServices(); }],
    ["useIncidentsList", () => { useIncidentsList(10); }],
    ["useServiceGraph", () => { useServiceGraph("checkout", 2); }],
  ];

  it.each(hookCases)("%s aborts its in-flight HTTP request on unmount", async (_name, useHook) => {
    const { signals } = createAbortAwareFetch();
    const localClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function Harness() {
      useHook();
      return null;
    }

    const { unmount } = renderWithClient(<Harness />, localClient);
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    unmount();
    await waitFor(() => expect(signals[0]?.aborted).toBe(true));
  });

  it("aborts the previous request when query keys change", async () => {
    const { signals } = createAbortAwareFetch();
    const localClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function Harness({ query }: { query: string }) {
      useQueryEvents(query);
      return null;
    }

    const { rerender } = renderWithClient(<Harness query="from events | take 5" />, localClient);
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    rerender(
      <QueryClientProvider client={localClient}>
        <Harness query="from events | take 10" />
      </QueryClientProvider>
    );

    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("forwards optional signal in useLqlQuery mutation", async () => {
    const { signals } = createAbortAwareFetch();
    const controller = new AbortController();
    let mutateAsync!: ReturnType<typeof useLqlQuery>["mutateAsync"];

    function Harness() {
      const mutation = useLqlQuery();
      mutateAsync = mutation.mutateAsync;
      return null;
    }

    renderWithClient(<Harness />);
    const pending = mutateAsync({
      query: "from events | take 1",
      signal: controller.signal,
    });
    await waitFor(() => expect(signals).toHaveLength(1));

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(true);
  });

  it("does not retry queries rejected with AbortError", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new DOMException("Aborted", "AbortError"));

    function Harness() {
      useRecentEvents(10);
      return null;
    }

    renderWithClient(<Harness />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["active collector", () => useAppStore.getState().setActiveCollector("edge-2")],
    ["active environment", () => useAppStore.getState().setActiveEnvironment("production")],
    ["active database connection", () => useAppStore.getState().setActiveDatabaseConnection("clickhouse")],
  ] as const)(
    "cancels and aborts active scoped queries when switching %s",
    async (_label, switchScope) => {
      const { signals } = createAbortAwareFetch();

      function Harness() {
        useRecentEvents(20);
        return null;
      }

      renderWithClient(<Harness />);
      await waitFor(() => expect(signals).toHaveLength(1));
      expect(signals[0]?.aborted).toBe(false);

      act(() => {
        switchScope();
      });

      await waitFor(() => expect(signals[0]?.aborted).toBe(true));
      await waitFor(() => expect(signals).toHaveLength(2));
      expect(signals[1]?.aborted).toBe(false);
    }
  );
});
