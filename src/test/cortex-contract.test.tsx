// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getServiceGraph, reconstructIncident } from "@/lib/api/cortex";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
import { IncidentGraphViewer } from "@/components/cortex/IncidentGraphViewer";
import { IncidentWorkbench } from "@/components/cortex/IncidentWorkbench";
import { useAppStore } from "@/stores/app.store";

const backendGraph = {
  nodes: [
    {
      id: "api",
      type: "service",
      label: "api",
      attributes: { health: "healthy", request_rate: 12, error_rate: 0.2, p95_latency_ms: 42, event_count: 18 },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "worker",
      type: "service",
      label: "worker",
      attributes: {},
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ],
  edges: [
    {
      id: "e1",
      from_node_id: "api",
      to_node_id: "worker",
      type: "depends_on",
      weight: 0.8,
      attributes: { call_rate: 6 },
      created_at: "2026-01-01T00:00:00Z",
    },
  ],
};

const backendIncident = {
  incident_id: "incident-42",
  timestamp: "2026-01-01T00:00:00Z",
  causal_chain: [
    {
      event_id: "event-1",
      timestamp: "2026-01-01T00:00:00Z",
      kind: "latency_spike",
      service: "api",
      description: "API latency increased",
      attributes: {},
      causal_edge: "root",
      signal_density: 0.8,
    },
  ],
  related_services: ["api"],
  similar_incidents: [
    {
      incident_id: "incident-old",
      timestamp: "2025-12-01T00:00:00Z",
      similarity: 0.9,
      shape: "API latency incident",
      resolution: "Restarted the worker",
      resolution_time_seconds: 30,
      success_rate: 0.8,
    },
  ],
  symptoms: [
    { type: "latency_spike", service: "api", description: "High API latency" },
  ],
  suggested_actions: [
    {
      action: "Restart worker",
      description: "Restart the affected worker service",
      success_rate: 0.8,
      avg_time_to_resolve_seconds: 30,
      priority: 1,
    },
  ],
  confidence: 0.8,
  explain: "The worker caused API latency.",
};

function stubJSONResponse(body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Cortex backend response contracts", () => {
  beforeEach(() => {
    useAppStore.setState({ cortexUrl: "http://localhost:9312", cortexApiKey: "" });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("requests a rooted graph on the registered route and adapts backend graph DTOs", async () => {
    const fetchMock = stubJSONResponse(backendGraph);

    const graph = await getServiceGraph("api", 2);

    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:9312/graph/service/api?depth=2");
    expect(graph.nodes[0]).toMatchObject({
      id: "api",
      name: "api",
      health: "healthy",
      request_rate: 12,
      error_rate: 0.2,
      p95_latency_ms: 42,
      event_count: 18,
    });
    expect(graph.edges[0]).toMatchObject({ source: "api", target: "worker", call_rate: 6 });

    expect(() => render(
      <MemoryRouter>
        <ServiceTopologyGraph graph={graph} />
      </MemoryRouter>
    )).not.toThrow();
    expect(screen.getByText("worker", { selector: "text" })).toBeTruthy();
  });

  it("adapts backend reconstruction DTOs before rendering the incident workbench", async () => {
    stubJSONResponse(backendIncident);

    const reconstruction = await reconstructIncident("incident-42");

    expect(reconstruction).toMatchObject({
      incident_id: "incident-42",
      title: "Incident incident-42",
      severity: "unknown",
      root_cause_service: "api",
      summary: "The worker caused API latency.",
      causal_chain: [{ id: "event-1", service: "api", description: "API latency increased", is_root_cause: true }],
      symptoms: ["High API latency"],
      remediations: [{ action: "Restart worker", description: "Restart the affected worker service", urgency: "immediate" }],
    });

    render(<IncidentWorkbench reconstruction={reconstruction} />);
    expect(screen.getByText("Incident incident-42")).toBeTruthy();
    expect(screen.getByText("Restart worker")).toBeTruthy();
  });

  it("renders ServiceTopologyGraph with static indicators, zoom/pan/reset controls, and viewport culling", () => {
    const graph = {
      nodes: [
        { id: "svc-0", name: "api-gateway", health: "healthy" as const, request_rate: 120, error_rate: 0.1, p95_latency_ms: 25, event_count: 1000 },
        { id: "svc-1", name: "auth-service", health: "healthy" as const, request_rate: 80, error_rate: 0.2, p95_latency_ms: 15, event_count: 800 },
        { id: "svc-2", name: "order-service", health: "degraded" as const, request_rate: 60, error_rate: 2.1, p95_latency_ms: 95, event_count: 600 },
        { id: "svc-3", name: "payment-service", health: "failing" as const, request_rate: 40, error_rate: 8.5, p95_latency_ms: 240, event_count: 400 },
        { id: "svc-4", name: "inventory-service", health: "healthy" as const, request_rate: 50, error_rate: 0.0, p95_latency_ms: 20, event_count: 500 },
        { id: "svc-5", name: "notification-service", health: "healthy" as const, request_rate: 30, error_rate: 0.1, p95_latency_ms: 18, event_count: 300 },
      ],
      edges: [
        { source: "svc-0", target: "svc-1", call_rate: 40, error_rate: 0.1, p95_latency_ms: 12 },
        { source: "svc-0", target: "svc-2", call_rate: 30, error_rate: 0.2, p95_latency_ms: 24 },
        { source: "svc-2", target: "svc-3", call_rate: 20, error_rate: 6.0, p95_latency_ms: 88 },
        { source: "svc-3", target: "svc-5", call_rate: 15, error_rate: 0.5, p95_latency_ms: 19 },
      ],
    };

    const { container } = render(
      <MemoryRouter>
        <ServiceTopologyGraph graph={graph} />
      </MemoryRouter>
    );

    // No perpetual ping/pulse animations
    expect(container.querySelector(".animate-ping")).toBeNull();
    expect(container.querySelector(".animate-pulse")).toBeNull();

    const svg = container.querySelector("svg") as SVGSVGElement;
    expect(svg.getAttribute("viewBox")).toBe("0 0 700 440");
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("100%");
    expect(container.querySelectorAll("svg g.cursor-pointer").length).toBe(6);

    // Zoom in repeatedly -> viewBox shrinks and off-screen nodes get culled
    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    for (let i = 0; i < 6; i++) {
      fireEvent.click(zoomInBtn);
    }
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("250%");
    expect(svg.getAttribute("viewBox")).not.toBe("0 0 700 440");
    expect(container.querySelectorAll("svg g.cursor-pointer").length).toBeLessThan(6);

    // Pan far away via pointer drag -> all nodes culled
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(svg, { pointerId: 1, button: 0, clientX: 2000, clientY: 2000 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 2000, clientY: 2000 });
    expect(container.querySelectorAll("svg g.cursor-pointer").length).toBe(0);

    // Reset restores viewBox and all nodes
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(svg.getAttribute("viewBox")).toBe("0 0 700 440");
    expect(screen.getByTestId("topology-zoom-indicator").textContent).toBe("100%");
    expect(container.querySelectorAll("svg g.cursor-pointer").length).toBe(6);
  });

  it("renders IncidentGraphViewer with static culprit ring, zoom/pan/reset controls, and viewport culling", () => {
    const incidentGraph = {
      incident_id: "inc-42",
      nodes: [
        { id: "n1", service: "api-gateway", label: "HTTP 502 spike", type: "event" as const, timestamp: "2026-01-01T00:00:00Z", is_culprit: false },
        { id: "n2", service: "order-service", label: "Timeout waiting", type: "event" as const, timestamp: "2026-01-01T00:00:01Z", is_culprit: false },
        { id: "n3", service: "payment-db", label: "Connection pool full", type: "metric_anomaly" as const, timestamp: "2026-01-01T00:00:02Z", is_culprit: true },
        { id: "n4", service: "worker", label: "Retry storm", type: "event" as const, timestamp: "2026-01-01T00:00:03Z", is_culprit: false },
      ],
      edges: [
        { source: "n1", target: "n2", relation: "caused" as const, confidence: 0.92 },
        { source: "n2", target: "n3", relation: "correlated" as const, confidence: 0.96 },
        { source: "n3", target: "n4", relation: "triggered" as const, confidence: 0.85 },
      ],
    };

    const { container } = render(<IncidentGraphViewer graph={incidentGraph} />);

    // No perpetual ping/pulse animations
    expect(container.querySelector(".animate-ping")).toBeNull();
    expect(container.querySelector(".animate-pulse")).toBeNull();

    const svg = screen.getByTestId("incident-graph-svg") as unknown as SVGSVGElement;
    expect(svg.getAttribute("viewBox")).toBe("0 0 680 280");
    expect(svg.querySelectorAll("g.cursor-pointer").length).toBe(4);

    // Zoom in and pan far off-screen to verify culling
    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    expect(screen.getByTestId("incident-zoom-indicator").textContent).toBe("150%");

    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(svg, { pointerId: 1, button: 0, clientX: 2500, clientY: 0 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 2500, clientY: 0 });
    expect(svg.querySelectorAll("g.cursor-pointer").length).toBe(0);

    // Reset restores full DAG
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(svg.getAttribute("viewBox")).toBe("0 0 680 280");
    expect(svg.querySelectorAll("g.cursor-pointer").length).toBe(4);
  });
});
