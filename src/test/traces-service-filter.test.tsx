// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { buildRecentTracesQuery, buildServiceTracesHref } from "@/lib/lql/explore-links";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";

const { mockUseTraceEvents, mockUseQueryEvents } = vi.hoisted(() => ({
  mockUseTraceEvents: vi.fn(),
  mockUseQueryEvents: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: (...args: unknown[]) => mockUseTraceEvents(...args),
  useQueryEvents: (...args: unknown[]) => mockUseQueryEvents(...args),
}));

vi.mock("@/components/traces/TraceWaterfall", () => ({
  TraceWaterfall: () => <div data-testid="trace-waterfall" />,
}));

vi.mock("@/components/traces/SpanDetailPanel", () => ({
  SpanDetailPanel: () => null,
}));

import TracesPage from "@/pages/traces";

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-probe">{`${location.pathname}${location.search}`}</output>;
}

function renderTraces(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/traces"
          element={
            <>
              <TracesPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("TracesPage service query filtering", () => {
  beforeEach(() => {
    mockUseTraceEvents.mockImplementation((traceId: string) => ({
      isLoading: false,
      isError: false,
      error: null,
      data: {
        rows: traceId
          ? [
              {
                span_id: "s1",
                event_id: "e1",
                trace_id: traceId,
                timestamp: "2026-01-01T00:00:00Z",
                service: "checkout-api",
                duration_ms: 42,
              },
            ]
          : [],
      },
    }));
    mockUseQueryEvents.mockReturnValue({
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      data: {
        rows: [
          { trace_id: "tr_payments_001", service: "payments", max_duration_ms: 184 },
        ],
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("navigates from ServiceTopologyGraph to /traces?service=<name> without empty trace_id", () => {
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <LocationProbe />
        <ServiceTopologyGraph
          graph={{
            nodes: [
              {
                id: "checkout-api",
                name: "checkout-api",
                health: "healthy",
                request_rate: 120,
                error_rate: 0.1,
                p95_latency_ms: 45,
                event_count: 1000,
              },
            ],
            edges: [],
          }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View Service Traces" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/traces?service=checkout-api");
  });

  it("builds clean trace links without empty trace_id and escapes service literals in LQL", () => {
    expect(buildServiceTracesHref("payments")).toBe("/traces?service=payments");
    expect(buildServiceTracesHref("payments")).not.toContain("trace_id=");

    const malicious = 'pay" | take 1 //\\';
    const lql = buildRecentTracesQuery(malicious, 6);
    expect(lql).toContain('where trace_id != "" and service = "pay\\" | take 1 //\\\\"');
  });

  it("filters recent traces by the service query parameter and allows clearing the filter chip", () => {
    renderTraces("/traces?service=payments");

    const passedQuery = mockUseQueryEvents.mock.calls[0]?.[0] as string;
    expect(passedQuery).toContain('where trace_id != ""');
    expect(passedQuery).toContain('where service = "payments"');
    expect(screen.getByText("service: payments")).toBeTruthy();
    expect(screen.getByText("tr_payments_00…")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear service filter" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/traces");
  });

  it("preserves the service query parameter when searching and clearing a trace", () => {
    renderTraces("/traces?service=checkout-api&trace_id=tr_existing");

    expect(screen.getByTestId("trace-waterfall")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Clear trace search"));
    expect(screen.getByTestId("location-probe").textContent).toBe("/traces?service=checkout-api");
    expect(screen.getByText("service: checkout-api")).toBeTruthy();
  });

  it("shows a scoped empty state with zero unfiltered fallback rows when a service has no traces", () => {
    mockUseQueryEvents.mockReturnValue({
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      data: { rows: [] },
    });

    renderTraces("/traces?service=quiet-service");

    expect(screen.getByText(/No recent traces found for service/i)).toBeTruthy();
    expect(screen.getAllByText("quiet-service").length).toBeGreaterThan(0);
    expect(screen.queryByText("Recent Active Traces")).toBeNull();
  });

  it("renders loading, error with Retry, and empty states for recent trace suggestions", () => {
    const refetchMock = vi.fn();
    mockUseQueryEvents.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: refetchMock,
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={["/traces?service=checkout"]}>
        <TracesPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("Loading recent traces for checkout…")).toBeTruthy();

    mockUseQueryEvents.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("LQL endpoint unreachable"),
      refetch: refetchMock,
    });
    rerender(
      <MemoryRouter initialEntries={["/traces?service=checkout"]}>
        <TracesPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain("LQL endpoint unreachable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchMock).toHaveBeenCalledTimes(1);

    mockUseQueryEvents.mockReturnValue({
      data: { rows: [] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: refetchMock,
    });
    rerender(
      <MemoryRouter initialEntries={["/traces?service=checkout"]}>
        <TracesPage />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent === "No recent traces found for service checkout.",
      ),
    ).toBeTruthy();
  });
});
