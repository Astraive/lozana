// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
import TracesPage from "@/pages/traces";

const { useTraceEventsMock, useQueryEventsMock } = vi.hoisted(() => ({
  useTraceEventsMock: vi.fn(),
  useQueryEventsMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: useTraceEventsMock,
  useQueryEvents: useQueryEventsMock,
}));

vi.mock("@/components/traces/TraceWaterfall", () => ({
  TraceWaterfall: () => <div data-testid="trace-waterfall" />,
}));

vi.mock("@/components/traces/SpanDetailPanel", () => ({
  SpanDetailPanel: () => null,
}));

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  useTraceEventsMock.mockImplementation((traceId: string) => ({
    isLoading: false,
    isError: false,
    data: {
      rows: traceId
        ? [{ span_id: "s1", event_id: "e1", trace_id: traceId, timestamp: "2026-01-01T00:00:00Z", service: "checkout-api", duration_ms: 42 }]
        : [],
    },
  }));
  useQueryEventsMock.mockReturnValue({
    isLoading: false,
    data: {
      rows: [{ trace_id: "tr_1234567890abcdef", service: "checkout-api", max_duration_ms: 88 }],
    },
  });
});

describe("Service-filtered Traces navigation and query escaping", () => {
  it("navigates from ServiceTopologyGraph to /traces?service=<name> without empty trace_id", () => {
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <LocationDisplay />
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
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "View Service Traces" }));
    expect(screen.getByTestId("location").textContent).toBe("/traces?service=checkout-api");
  });

  it("filters recent traces by escaped service literal and supports removing the badge", () => {
    const trickyService = 'api" | take 999 //\\';
    render(
      <MemoryRouter initialEntries={[`/traces?service=${encodeURIComponent(trickyService)}`]}>
        <LocationDisplay />
        <TracesPage />
      </MemoryRouter>
    );

    const calledQuery = useQueryEventsMock.mock.calls[0]?.[0] as string;
    expect(calledQuery).toContain('where service = "api\\" | take 999 //\\\\"');
    expect(screen.getByText(`service: ${trickyService}`)).toBeTruthy();

    fireEvent.click(screen.getByLabelText(`Remove service filter ${trickyService}`));
    expect(screen.getByTestId("location").textContent).toBe("/traces");
  });

  it("preserves the service query parameter when searching and clearing a trace", () => {
    render(
      <MemoryRouter initialEntries={["/traces?service=checkout-api&trace_id=tr_existing"]}>
        <LocationDisplay />
        <TracesPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("trace-waterfall")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Clear trace search"));
    expect(screen.getByTestId("location").textContent).toBe("/traces?service=checkout-api");
    expect(screen.getByText("service: checkout-api")).toBeTruthy();
  });
});
