// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ServicesPage from "@/pages/services";

const { useDistinctServicesMock, useServiceGraphMock } = vi.hoisted(() => ({
  useDistinctServicesMock: vi.fn(),
  useServiceGraphMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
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
  it("lists discovered services, filters by search, and loads topology on one click", () => {
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <ServicesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("Discovered Services (3)")).toBeTruthy();
    expect(screen.getByText("checkout-api")).toBeTruthy();
    expect(screen.getByText("payments-worker")).toBeTruthy();
    expect(screen.getByText("auth-gateway")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("Search services..."), {
      target: { value: "pay" },
    });
    expect(screen.getByText("Discovered Services (1)")).toBeTruthy();
    expect(screen.getByText("payments-worker")).toBeTruthy();
    expect(screen.queryByText("checkout-api")).toBeNull();

    fireEvent.click(screen.getByText("payments-worker"));

    expect((screen.getByLabelText("Topology root service") as HTMLInputElement).value).toBe(
      "payments-worker"
    );
    expect(useServiceGraphMock).toHaveBeenLastCalledWith("payments-worker");
    expect(screen.getByTestId("topology-graph").textContent).toBe("payments-worker");
  });

  it("navigates to service-filtered traces from a discovered service card", () => {
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <LocationDisplay />
        <ServicesPage />
      </MemoryRouter>
    );

    const viewTracesButtons = screen.getAllByRole("button", { name: "View traces" });
    fireEvent.click(viewTracesButtons[0]);

    expect(screen.getByTestId("location").textContent).toBe("/traces?service=checkout-api");
  });

  it("keeps manual root input usable when service discovery fails", () => {
    useDistinctServicesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/services"]}>
        <ServicesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("Service discovery unavailable")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Topology root service"), {
      target: { value: "custom-svc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load topology" }));

    expect(useServiceGraphMock).toHaveBeenLastCalledWith("custom-svc");
    expect(screen.getByTestId("topology-graph").textContent).toBe("custom-svc");
  });
});
