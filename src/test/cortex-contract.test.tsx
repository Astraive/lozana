// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getServiceGraph, reconstructIncident } from "@/lib/api/cortex";
import { ServiceTopologyGraph } from "@/components/topology/ServiceTopologyGraph";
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
});
