// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  LOZA_EVENT_KINDS,
  LOZA_EVENT_STATES,
  type LozaEvent,
} from "@/types/event";
import { normalizeLozaEvent, normalizeQueryRow } from "@/lib/api/events";
import { buildTraceTree } from "@/lib/traces/trace-builder";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { SpanDetailPanel } from "@/components/traces/SpanDetailPanel";
import { FacetSidebar } from "@/components/explorer/FacetSidebar";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import ErrorsPage from "@/pages/errors";
import AlertsPage from "@/pages/alerts";

const {
  useErrorGroupsMock,
  useErrorSummaryMock,
  useErrorTrendsMock,
  useErrorGroupSamplesMock,
  useErrorGroupTriageMock,
  useUpdateErrorGroupTriageMock,
} = vi.hoisted(() => ({
  useErrorGroupsMock: vi.fn(),
  useErrorSummaryMock: vi.fn(),
  useErrorTrendsMock: vi.fn(),
  useErrorGroupSamplesMock: vi.fn(),
  useErrorGroupTriageMock: vi.fn(),
  useUpdateErrorGroupTriageMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorSummary: useErrorSummaryMock,
  useErrorTrends: useErrorTrendsMock,
  useErrorGroupSamples: useErrorGroupSamplesMock,
  useErrorGroupTriage: useErrorGroupTriageMock,
  useUpdateErrorGroupTriage: useUpdateErrorGroupTriageMock,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  useErrorSummaryMock.mockReturnValue({
    data: { rows: [{ event_count: 0 }] },
    isLoading: false,
    isError: false,
  });
  useErrorTrendsMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
  });
  useErrorGroupSamplesMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
  });
  useErrorGroupTriageMock.mockReturnValue({
    data: {},
    isLoading: false,
    isError: false,
  });
  useUpdateErrorGroupTriageMock.mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
  });
});

const CANONICAL_ERROR_EVENT: LozaEvent = {
  schema_version: "v1",
  event_version: "v1",
  event_id: "evt-canonical-1",
  timestamp: "2026-12-11T20:00:00.000Z",
  service: { name: "billing-api", version: "2.1.0" },
  deployment: { environment: "production", region: "us-east-1" },
  event: "charge.failed",
  kind: "http",
  level: "error",
  outcome: "error",
  event_state: "finished",
  duration_ms: 42,
  trace_id: "tr-canon-1",
  span_id: "sp-child-1",
  parent_span_id: "sp-root-1",
  http: {
    method: "POST",
    path: "/v1/charges",
    route: "/v1/charges",
    status_code: 502,
    host: "billing-prod-01.internal",
  },
  error: {
    type: "GatewayTimeoutError",
    code: "ERR_GW_TIMEOUT",
    message: "Upstream stripe gateway timed out",
    stack: "GatewayTimeoutError: timeout\n  at charge (/app/billing.ts:88:11)",
  },
  sdk: { name: "loza-js", version: "0.4.1", language: "typescript" },
  processes: [
    {
      step: 1,
      name: "validate_card",
      started_at_ms: 0,
      ended_at_ms: 12,
      duration_ms: 12,
      outcome: "success",
    },
    {
      step: 2,
      name: "dispatch_gateway",
      started_at_ms: 12,
      ended_at_ms: 42,
      duration_ms: 30,
      outcome: "error",
    },
  ],
};

const LEGACY_PROJECTED_ROW: Record<string, unknown> = {
  event_id: "evt-legacy-1",
  timestamp: "2026-12-11T20:01:00.000Z",
  service: "legacy-checkout",
  event_name: "checkout.failed",
  kind: "http",
  level: "error",
  outcome: "error",
  event_state: "dropped",
  http_status: 503,
  http_method: "POST",
  http_path: "/checkout",
  region: "eu-west-1",
  host: "checkout-eu-02.internal",
  error_type: "LegacyUpstreamError",
  error_code: "ERR_503",
  error_message: "Legacy gateway unavailable",
  error_stack: "Error: Legacy gateway unavailable\n  at Legacy.run (/app/legacy.ts:12:5)",
  sdk_name: "loza-py",
  sdk_version: "0.3.0",
  process: [
    { step: 1, name: "legacy_step", status: "failed", duration_ms: 18 },
  ],
};

describe("Canonical LozaEvent contract and normalizer", () => {
  it("exports all 10 canonical event kinds and dropped event_state", () => {
    expect(LOZA_EVENT_KINDS).toEqual([
      "event",
      "http",
      "job",
      "queue",
      "cli",
      "cron",
      "log",
      "checkpoint",
      "agent",
      "ai",
    ]);
    expect(LOZA_EVENT_STATES).toContain("dropped");
  });

  it("normalizes canonical nested events without losing nested structures", () => {
    const normalized = normalizeLozaEvent(CANONICAL_ERROR_EVENT);
    expect(normalized.service).toEqual({ name: "billing-api", version: "2.1.0" });
    expect(normalized.parent_span_id).toBe("sp-root-1");
    expect(normalized.deployment).toEqual({ environment: "production", region: "us-east-1" });
    expect(normalized.http?.status_code).toBe(502);
    expect(normalized.status_code).toBe(502);
    expect(normalized.http?.host).toBe("billing-prod-01.internal");
    expect(normalized.error).toEqual(CANONICAL_ERROR_EVENT.error);
    expect(normalized.processes).toHaveLength(2);
    expect(normalized.sdk).toEqual({ name: "loza-js", version: "0.4.1", language: "typescript" });
  });

  it("normalizes legacy flat and DuckDB projected rows into canonical shape", () => {
    const normalized = normalizeLozaEvent(LEGACY_PROJECTED_ROW);
    expect(normalized.event).toBe("checkout.failed");
    expect(normalized.status_code).toBe(503);
    expect(normalized.http?.status_code).toBe(503);
    expect(normalized.http?.method).toBe("POST");
    expect(normalized.http?.path).toBe("/checkout");
    expect(normalized.http?.host).toBe("checkout-eu-02.internal");
    expect(normalized.deployment?.region).toBe("eu-west-1");
    expect(normalized.error).toEqual({
      type: "LegacyUpstreamError",
      code: "ERR_503",
      message: "Legacy gateway unavailable",
      stack: "Error: Legacy gateway unavailable\n  at Legacy.run (/app/legacy.ts:12:5)",
    });
    expect(normalized.sdk).toEqual({ name: "loza-py", version: "0.3.0" });
    expect(normalized.processes).toHaveLength(1);
    expect(normalized.processes?.[0].outcome).toBe("failed");
    expect(normalized.event_state).toBe("dropped");
  });

  it("preserves aggregate columns when normalizing query rows", () => {
    const aggRow = normalizeQueryRow({ error_type: "TimeoutError", event_count: 14 });
    expect(aggRow.event_count).toBe(14);
    expect(aggRow.error_type).toBe("TimeoutError");
    expect((aggRow.error as { type?: string })?.type).toBe("TimeoutError");
  });
});

describe("Trace builder and SpanDetailPanel with canonical and legacy fixtures", () => {
  it("builds trace hierarchy and extracts processes and errors from canonical nested events", () => {
    const rootEvent: LozaEvent = {
      schema_version: "v1",
      event_version: "v1",
      event_id: "evt-root-1",
      timestamp: "2026-12-11T19:59:59.950Z",
      service: { name: "edge-gateway", version: "1.0.0" },
      event: "POST /v1/charges",
      kind: "http",
      level: "info",
      outcome: "success",
      duration_ms: 95,
      trace_id: "tr-canon-1",
      span_id: "sp-root-1",
    };

    const tree = buildTraceTree([rootEvent, CANONICAL_ERROR_EVENT]);
    expect(tree.root_spans).toHaveLength(1);
    expect(tree.root_spans[0].service).toBe("edge-gateway");
    expect(tree.root_spans[0].children).toHaveLength(1);

    const child = tree.root_spans[0].children[0];
    expect(child.service).toBe("billing-api");
    expect(child.parent_span_id).toBe("sp-root-1");
    expect(child.processes).toHaveLength(2);
    expect(child.error?.type).toBe("GatewayTimeoutError");
    expect(child.error?.stack).toContain("billing.ts:88:11");
    expect(child.status_code).toBe(502);

    render(
      <SpanDetailPanel span={child} open={true} onOpenChange={() => {}} />
    );
    expect(screen.getByText("Steps (2)")).toBeTruthy();
    expect(screen.getByText("GatewayTimeoutError")).toBeTruthy();
    expect(screen.getByText("Upstream stripe gateway timed out")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(screen.getByText("sp-root-1")).toBeTruthy();
  });
});

describe("EventDetailDrawer and ErrorsPage with canonical and legacy fixtures", () => {
  it("renders canonical nested error, deployment, http, and process steps in EventDetailDrawer", () => {
    render(
      <EventDetailDrawer
        event={CANONICAL_ERROR_EVENT}
        open={true}
        onOpenChange={() => {}}
      />
    );

    expect(screen.getByText("billing-api")).toBeTruthy();
    expect(screen.getByText("HTTP 502")).toBeTruthy();
    expect(screen.getByText("us-east-1")).toBeTruthy();
    expect(screen.getByText("billing-prod-01.internal")).toBeTruthy();
    expect(screen.getByText("Lifecycle (2)")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Error/ }));
    expect(screen.getByText(/GatewayTimeoutError \(ERR_GW_TIMEOUT\)/)).toBeTruthy();
    expect(screen.getByText("Upstream stripe gateway timed out")).toBeTruthy();
    expect(screen.getByText(/billing\.ts:88:11/)).toBeTruthy();
  });

  it("renders legacy projected row details in EventDetailDrawer", () => {
    render(
      <EventDetailDrawer
        event={LEGACY_PROJECTED_ROW}
        open={true}
        onOpenChange={() => {}}
      />
    );

    expect(screen.getByText("legacy-checkout")).toBeTruthy();
    expect(screen.getByText("HTTP 503")).toBeTruthy();
    expect(screen.getByText("eu-west-1")).toBeTruthy();
    expect(screen.getByText("checkout-eu-02.internal")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Error/ }));
    expect(screen.getByText(/LegacyUpstreamError \(ERR_503\)/)).toBeTruthy();
    expect(screen.getByText("Legacy gateway unavailable")).toBeTruthy();
  });

  it("groups canonical nested error events and legacy flat error rows on ErrorsPage", () => {
    useErrorGroupsMock.mockReturnValue({
      data: { rows: [CANONICAL_ERROR_EVENT, LEGACY_PROJECTED_ROW] },
      isLoading: false,
      isError: false,
    });
    useErrorGroupSamplesMock.mockReturnValue({
      data: { rows: [CANONICAL_ERROR_EVENT] },
      isLoading: false,
      isError: false,
    });

    render(
      <MemoryRouter>
        <ErrorsPage />
      </MemoryRouter>
    );

    expect(screen.getByText("GatewayTimeoutError")).toBeTruthy();
    expect(screen.getByText("ERR_GW_TIMEOUT")).toBeTruthy();
    expect(screen.getAllByText("billing-api").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("LegacyUpstreamError")).toBeTruthy();

    fireEvent.click(screen.getByText("GatewayTimeoutError"));
    expect(screen.getByText(/billing\.ts:88:11/)).toBeTruthy();
  });
});

describe("FacetSidebar, EventDataGrid, and AlertsPage canonical fields", () => {
  it("extracts canonical http.host, error.type, and service.name in FacetSidebar", () => {
    render(
      <FacetSidebar
        events={[CANONICAL_ERROR_EVENT, LEGACY_PROJECTED_ROW]}
        onAddFilter={() => {}}
      />
    );

    expect(screen.getByText("http.host")).toBeTruthy();
    expect(screen.getByText("error.type")).toBeTruthy();
    expect(screen.getByText("billing-api")).toBeTruthy();
  });

  it("renders service object name and http.status_code badge in EventDataGrid", () => {
    render(
      <EventDataGrid
        columns={["service", "http.status_code"]}
        events={[
          {
            event_id: "evt-grid-1",
            service: { name: "billing-api", version: "2.1.0" },
            "http.status_code": 502,
          },
        ]}
        onSelectEvent={() => {}}
      />
    );

    expect(screen.getByText("billing-api")).toBeTruthy();
    expect(screen.getByText("502")).toBeTruthy();
  });

  it("queries event_state = \"dropped\" in the Collector Drops preset alert", () => {
    render(
      <MemoryRouter>
        <AlertsPage />
      </MemoryRouter>
    );
    expect(
      screen.getByText('from events | where event_state = "dropped" | summarize count()')
    ).toBeTruthy();
    expect(
      screen.queryByText('from events | where outcome = "dropped" | summarize count()')
    ).toBeNull();
  });
});
