// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { ServiceGraph } from "@/types/cortex";

const mockUseTopServices = vi.fn();
const mockUseDistinctServices = vi.fn();
const mockUseServiceGraph = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useTopServices: (...args: unknown[]) => mockUseTopServices(...args),
  useDistinctServices: (...args: unknown[]) => mockUseDistinctServices(...args),
  useServiceGraph: (...args: unknown[]) => mockUseServiceGraph(...args),
}));

import ServicesPage from "@/pages/services";

const sampleGraph: ServiceGraph = {
  nodes: [
    {
      id: "checkout",
      name: "checkout",
      version: "1.9.0",
      health: "healthy",
      request_rate: 520,
      error_rate: 0.4,
      p95_latency_ms: 48,
      event_count: 24500,
    },
    {
      id: "api-gateway",
      name: "api-gateway",
      version: "3.1.0",
      health: "healthy",
      request_rate: 890,
      error_rate: 0.1,
      p95_latency_ms: 22,
      event_count: 41000,
    },
    {
      id: "payments",
      name: "payments",
      version: "2.4.1",
      health: "degraded",
      request_rate: 412,
      error_rate: 6.2,
      p95_latency_ms: 184,
      event_count: 18400,
    },
    {
      id: "inventory",
      name: "inventory",
      version: "1.2.0",
      health: "healthy",
      request_rate: 210,
      error_rate: 0.3,
      p95_latency_ms: 35,
      event_count: 9200,
    },
  ],
  edges: [
    { source: "api-gateway", target: "checkout", call_rate: 480, error_rate: 0.2, p95_latency_ms: 30 },
    { source: "checkout", target: "payments", call_rate: 380, error_rate: 6.2, p95_latency_ms: 184 },
    { source: "api-gateway", target: "payments", call_rate: 32, error_rate: 2.1, p95_latency_ms: 140 },
    { source: "checkout", target: "inventory", call_rate: 210, error_rate: 0.1, p95_latency_ms: 35 },
    { source: "payments", target: "stripe-proxy", call_rate: 350, error_rate: 5.5, p95_latency_ms: 142 },
  ],
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-probe">{`${location.pathname}${location.search}`}</output>;
}

function renderServices(initialEntry = "/services") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/services"
          element={
            <>
              <ServicesPage />
              <LocationProbe />
            </>
          }
        />
        <Route path="/traces" element={<LocationProbe />} />
        <Route path="/explore" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ServicesPage and ServiceTopologyGraph", () => {
  beforeEach(() => {
    mockUseTopServices.mockReturnValue({
      isLoading: false,
      data: {
        columns: ["service", "event_count"],
        rows: [
          { service: "checkout", event_count: 24500 },
          { service: "api-gateway", event_count: 41000 },
          { service: "payments", event_count: 18400 },
        ],
      },
    });
    mockUseDistinctServices.mockReturnValue({
      isLoading: false,
      data: ["checkout", "inventory", "auth-service"],
    });
    mockUseServiceGraph.mockImplementation((service: string) => ({
      isLoading: false,
      error: null,
      data: service ? sampleGraph : undefined,
      refetch: vi.fn(),
    }));
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("auto-selects the top active service from Collector when opened without a service param", async () => {
    renderServices("/services");

    await waitFor(() => {
      expect(screen.getByTestId("location-probe").textContent).toBe("/services?service=checkout");
    });
    expect(mockUseServiceGraph).toHaveBeenCalledWith("checkout", 2);
    expect(screen.getByText("4 services")).toBeTruthy();
  });

  it("restores root service, selected node, depth, and tab from URL query parameters", () => {
    renderServices("/services?service=checkout&selected=payments&depth=3");

    expect(mockUseServiceGraph).toHaveBeenCalledWith("checkout", 3);
    expect(screen.getByRole("heading", { name: "payments" })).toBeTruthy();
    expect(screen.getByLabelText("Topology depth 3")).toBeTruthy();
  });

  it("allows manual root service entry in the picker when Collector returns no services", async () => {
    mockUseTopServices.mockReturnValue({ isLoading: false, data: { columns: [], rows: [] } });
    mockUseDistinctServices.mockReturnValue({ isLoading: false, data: [] });

    renderServices("/services");

    expect(screen.getByText("Choose a topology root")).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Root service" }));
    const input = screen.getByLabelText("Filter or enter root service");
    fireEvent.change(input, { target: { value: "custom-billing" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("location-probe").textContent).toBe("/services?service=custom-billing");
    });
  });

  it("highlights matching nodes and dims non-matching nodes in topology mode and filters cards in grid mode", () => {
    renderServices("/services?service=checkout");

    const searchInput = screen.getByLabelText("Search services");
    fireEvent.change(searchInput, { target: { value: "pay" } });

    const paymentsNode = document.querySelector('[data-node-id="payments"]');
    const inventoryNode = document.querySelector('[data-node-id="inventory"]');
    expect(paymentsNode?.getAttribute("data-search-match")).toBe("true");
    expect(paymentsNode?.getAttribute("data-dimmed")).toBe("false");
    expect(inventoryNode?.getAttribute("data-search-match")).toBe("false");
    expect(inventoryNode?.getAttribute("data-dimmed")).toBe("true");
    expect(screen.getByText("1 match")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Service Cards \(1\)/ }));
    expect(screen.getByTestId("location-probe").textContent).toContain("tab=grid");
    expect(screen.getByRole("heading", { name: "payments" })).toBeTruthy();
  });

  it("supports zoom in, zoom out, fit, and reset controls on the topology canvas", () => {
    const { container } = renderServices("/services?service=checkout");
    const svg = container.querySelector('svg[role="group"]') as SVGSVGElement;

    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("100%");
    expect(svg.getAttribute("viewBox")).toBe("0 0 700 440");

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("125%");
    expect(svg.getAttribute("viewBox")).not.toBe("0 0 700 440");

    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("100%");

    fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
    expect(svg.getAttribute("viewBox")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("100%");
    expect(svg.getAttribute("viewBox")).toBe("0 0 700 440");
  });

  it("supports keyboard navigation across nodes with arrow keys, Enter, and Escape", () => {
    renderServices("/services?service=checkout");

    const checkoutNode = document.querySelector('[data-node-id="checkout"]') as SVGGElement;
    const apiGatewayNode = document.querySelector('[data-node-id="api-gateway"]') as SVGGElement;
    expect(checkoutNode.getAttribute("tabindex")).toBe("0");

    checkoutNode.focus();
    fireEvent.keyDown(checkoutNode, { key: "ArrowRight" });
    expect(document.activeElement).toBe(apiGatewayNode);

    fireEvent.keyDown(apiGatewayNode, { key: "Enter" });
    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/services?service=checkout&selected=api-gateway",
    );

    fireEvent.keyDown(apiGatewayNode, { key: "Escape" });
    expect(screen.getByTestId("location-probe").textContent).toBe("/services?service=checkout");
  });

  it("focuses in-graph neighbors and re-roots with a breadcrumb trail on out-of-graph or re-root clicks", () => {
    renderServices("/services?service=checkout&selected=payments");

    // Click inbound caller present in graph -> focuses api-gateway
    fireEvent.click(screen.getByRole("button", { name: /api-gateway.*32 req\/s/ }));
    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/services?service=checkout&selected=api-gateway",
    );

    // Go back to payments and click downstream stripe-proxy (not in graph) -> re-roots with breadcrumb
    const paymentsNode = document.querySelector('[data-node-id="payments"]') as SVGGElement;
    fireEvent.click(paymentsNode);
    fireEvent.click(screen.getByRole("button", { name: /stripe-proxy.*142ms/ }));

    expect(screen.getByTestId("location-probe").textContent).toBe("/services?service=stripe-proxy");
    const breadcrumb = screen.getByRole("navigation", { name: "Topology root breadcrumb" });
    expect(breadcrumb.textContent).toContain("checkout");
    expect(breadcrumb.textContent).toContain("stripe-proxy");

    // Clicking prior breadcrumb returns to checkout
    fireEvent.click(within(breadcrumb).getByRole("button", { name: "checkout" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/services?service=checkout");
  });

  it("routes View Service Traces to /traces?service=<name> without an empty trace_id param", () => {
    renderServices("/services?service=checkout&selected=payments");

    fireEvent.click(screen.getByRole("button", { name: /View Service Traces/ }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/traces?service=payments");
  });
});
