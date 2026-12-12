// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ServicesPage from "@/pages/services";

const { useTopServicesMock, useDistinctServicesMock, useServiceGraphMock } = vi.hoisted(() => ({
  useTopServicesMock: vi.fn(),
  useDistinctServicesMock: vi.fn(),
  useServiceGraphMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useTopServices: useTopServicesMock,
  useDistinctServices: useDistinctServicesMock,
  useServiceGraph: useServiceGraphMock,
}));

vi.mock("@/components/topology/ServiceTopologyGraph", () => ({
  ServiceTopologyGraph: ({ graph }: { graph: { nodes: { name: string }[] } }) => (
    <div data-testid="topology-graph">{graph.nodes.map((n) => n.name).join(",")}</div>
  ),
}));

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  useTopServicesMock.mockReturnValue({
    data: { columns: ["service", "event_count"], rows: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  useDistinctServicesMock.mockReturnValue({
    data: ["checkout-api", "payments-worker", "auth-gateway"],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  useServiceGraphMock.mockImplementation((service: string) => ({
    data: service
      ? {
          nodes: [
            {
              id: service,
              name: service,
              health: "healthy",
              request_rate: 100,
              error_rate: 0.1,
              p95_latency_ms: 42,
              event_count: 500,
            },
          ],
          edges: [],
        }
      : undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }));
});

describe("ServicesPage discovered services picker", () => {
  it("lists discovered services in quick-pick chips and picker, and loads topology on one click", async () => {
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <LocationDisplay />
        <ServicesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/services?service=checkout-api");
    });

    expect(screen.getByRole("button", { name: "payments-worker" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "auth-gateway" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "payments-worker" }));

    expect(useServiceGraphMock).toHaveBeenLastCalledWith("payments-worker", 2);
    expect(screen.getByTestId("topology-graph").textContent).toBe("payments-worker");
    expect(screen.getByTestId("location").textContent).toBe("/services?service=payments-worker");
  });

  it("keeps manual root input usable and shows honest error state when service discovery fails", async () => {
    useTopServicesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    });
    useDistinctServicesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/services"]}>
        <LocationDisplay />
        <ServicesPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Service discovery unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Root service" }));
    const input = screen.getByLabelText("Filter or enter root service");
    fireEvent.change(input, { target: { value: "custom-svc" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(useServiceGraphMock).toHaveBeenLastCalledWith("custom-svc", 2);
    });
    expect(screen.getByTestId("topology-graph").textContent).toBe("custom-svc");
  });
});
