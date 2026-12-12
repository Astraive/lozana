// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TracesPage from "@/pages/traces";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";

const { useTraceEventsMock, useQueryEventsMock } = vi.hoisted(() => ({
  useTraceEventsMock: vi.fn(),
  useQueryEventsMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: useTraceEventsMock,
  useQueryEvents: useQueryEventsMock,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  useTraceEventsMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
  });
});

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

describe("TracesPage service filter and recent traces states", () => {
  it("escapes the service query parameter with lqlStringLiteral and allows clearing the filter chip", () => {
    useQueryEventsMock.mockReturnValue({
      data: { rows: [{ trace_id: "tr_svc_1234567890", service: 'api" | drop', max_duration_ms: 42 }] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={[`/traces?service=${encodeURIComponent('api" | drop')}`]}>
        <LocationDisplay />
        <TracesPage />
      </MemoryRouter>,
    );

    expect(useQueryEventsMock).toHaveBeenCalledWith(
      expect.stringContaining('and service = "api\\" | drop"'),
      {},
      6,
      true,
    );
    expect(screen.getByText('Service: api" | drop')).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear service filter" }));
    expect(screen.getByTestId("location").textContent).toBe("/traces");
  });

  it("renders loading, error with Retry, and empty states for recent trace suggestions", () => {
    const refetchMock = vi.fn();
    useQueryEventsMock.mockReturnValue({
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

    useQueryEventsMock.mockReturnValue({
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

    useQueryEventsMock.mockReturnValue({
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
    expect(screen.getByText('No recent traces found for service "checkout".')).toBeTruthy();
  });
});

describe("ServiceTopologyGraph View Service Traces navigation", () => {
  it("navigates to /traces?service=<name> without an empty trace_id parameter", () => {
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
                request_rate: 12,
                error_rate: 0.1,
                p95_latency_ms: 35,
                event_count: 100,
              },
            ],
            edges: [],
          }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View Service Traces" }));
    expect(screen.getByTestId("location").textContent).toBe("/traces?service=checkout-api");
  });
});
