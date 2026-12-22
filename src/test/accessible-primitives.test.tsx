// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Copy, Maximize2 } from "lucide-react";

import { Label } from "@/components/ui/label";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { IconButton } from "@/components/ui/icon-button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PanelWrapper } from "@/components/panels/PanelWrapper";
import { VariableBar } from "@/components/dashboard/VariableBar";
import { LiveTailView } from "@/components/live/LiveTailView";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";
import { PanelEditorModal } from "@/components/dashboard/PanelEditorModal";
import { TraceWaterfall } from "@/components/traces/TraceWaterfall";
import QueriesPage from "@/pages/queries";
import SettingsPage from "@/pages/settings";
import ErrorsPage from "@/pages/errors";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { useSavedQueriesStore } from "@/stores/saved-queries.store";
import type { Panel } from "@/types/dashboard";
import type { TraceTree } from "@/lib/traces/trace-builder";

vi.mock("@monaco-editor/react", () => ({ default: () => <div data-testid="monaco-mock" /> }));
vi.mock("@/components/panels/PanelRenderer", () => ({ PanelRenderer: () => <div data-testid="panel-preview" /> }));
vi.mock("@/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hooks")>();
  return {
    ...actual,
    useDistinctServices: () => ({ data: ["checkout"], isLoading: false, isError: false }),
    useDistinctEnvironments: () => ({ data: ["production"], isLoading: false, isError: false }),
    useErrorGroups: () => ({
      data: {
        rows: [
          {
            service: "checkout",
            error_type: "TimeoutError",
            error_code: "ERR_TIMEOUT",
            message_pattern: "Upstream timeout",
            count: 3,
            first_seen: "2026-01-01T11:00:00Z",
            last_seen: "2026-01-01T12:00:00Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    }),
    useErrorSummary: () => ({
      data: { rows: [{ event_count: 3 }] },
      isLoading: false,
      isError: false,
      error: null,
    }),
    useErrorOccurrences: () => ({
      data: { rows: [] },
      isLoading: false,
      isError: false,
      error: null,
    }),
    useErrorEvents: () => ({
      data: {
        rows: [
          {
            event_id: "evt-1",
            service: "checkout",
            level: "error",
            error_type: "TimeoutError",
            error_code: "ERR_TIMEOUT",
            error_message: "Upstream timeout",
            timestamp: "2026-01-01T12:00:00Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    }),
  };
});
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    listDatabaseConnections: vi.fn().mockResolvedValue([
      {
        name: "primary-duckdb",
        backend: "duckdb",
        path: "/var/lib/loza/events.duckdb",
        primary: true,
        health: "healthy",
      },
      {
        name: "analytics-ch",
        backend: "clickhouse",
        host: "ch.internal",
        port: 8123,
        database: "loza",
        primary: false,
        health: "healthy",
      },
    ]),
    queryLqlEvents: vi.fn().mockResolvedValue({
      rows: [
        {
          event_id: "evt-1",
          service: "checkout",
          level: "error",
          error_type: "TimeoutError",
          error_code: "ERR_TIMEOUT",
          error_message: "Upstream timeout",
          timestamp: "2026-01-01T12:00:00Z",
        },
      ],
      columns: ["event_id", "service", "level"],
      duration_ms: 12,
    }),
  };
});

function renderWithQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
});

describe("Shared accessible UI primitives", () => {
  it("associates Label and FormField with child controls and supports srOnly", () => {
    render(
      <div>
        <FormField label="Endpoint URL" description="Collector base URL">
          <Input placeholder="http://localhost:9308" />
        </FormField>
        <FormField label="Compact Filter" srOnly>
          {({ id }) => (
            <Select id={id} defaultValue="all">
              <option value="all">All</option>
            </Select>
          )}
        </FormField>
        <Label htmlFor="standalone-input">Standalone</Label>
        <input id="standalone-input" />
      </div>
    );

    const endpointInput = screen.getByLabelText("Endpoint URL");
    expect(endpointInput.tagName).toBe("INPUT");
    expect(endpointInput.getAttribute("aria-describedby")).toBeTruthy();

    const compactSelect = screen.getByLabelText("Compact Filter");
    expect(compactSelect.tagName).toBe("SELECT");
    const compactLabel = screen.getByText("Compact Filter");
    expect(compactLabel.className).toContain("sr-only");

    expect(screen.getByLabelText("Standalone").id).toBe("standalone-input");
  });

  it("preserves label linkage when a FormField child specifies an explicit id", () => {
    render(
      <div>
        <FormField label="Custom Child Field" description="Helper text">
          <Input id="custom-child-id" />
        </FormField>
        <FormField label="Override Field" id="override-field-id">
          <Input id="ignored-child-id" />
        </FormField>
      </div>
    );

    const customInput = screen.getByLabelText("Custom Child Field");
    expect(customInput.id).toBe("custom-child-id");
    expect(customInput.getAttribute("aria-describedby")).toBe("custom-child-id-description");

    const overrideInput = screen.getByLabelText("Override Field");
    expect(overrideInput.id).toBe("override-field-id");
  });

  it("enforces required accessible props at compile time", () => {
    // Compile-time checks: omitting required props must fail tsc.
    const compileChecks = () => (
      <>
        {/* @ts-expect-error IconButton requires label */}
        <IconButton>
          <Copy />
        </IconButton>
        {/* @ts-expect-error ToggleButton requires pressed */}
        <ToggleButton>Toggle</ToggleButton>
        {/* @ts-expect-error Select requires id, aria-label, or aria-labelledby */}
        <Select>
          <option value="a">A</option>
        </Select>
      </>
    );
    expect(typeof compileChecks).toBe("function");
  });

  it("renders IconButton with aria-label, aria-pressed, and aria-hidden icon", () => {
    render(
      <IconButton label="Expand panel" pressed={false}>
        <Maximize2 data-testid="icon-svg" />
      </IconButton>
    );

    const button = screen.getByRole("button", { name: "Expand panel" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("icon-svg").getAttribute("aria-hidden")).toBe("true");
  });

  it("forwards refs and merges DropdownMenuTrigger render props cleanly on IconButton", () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<IconButton label="Panel actions" />}>
          <Copy />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Edit Panel</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    const trigger = screen.getByRole("button", { name: "Panel actions" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Edit Panel" })).toBeTruthy();
  });

  it("renders ToggleButton with aria-pressed", () => {
    render(
      <div>
        <ToggleButton pressed={true}>Active Mode</ToggleButton>
        <ToggleButton pressed={false}>Inactive Mode</ToggleButton>
      </div>
    );

    expect(screen.getByRole("button", { name: "Active Mode" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Inactive Mode" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Migrated Lozana views accessibility", () => {
  beforeEach(() => {
    // Ensure matchMedia exists in jsdom for ThemeProvider
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it("exposes accessible names and states in PanelWrapper", () => {
    const panel: Panel = {
      id: "panel-1",
      title: "Request Latency",
      type: "timeseries",
      query: "from events | limit 10",
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    renderWithQueryClient(
      <PanelWrapper panel={panel} onEdit={() => {}} onDelete={() => {}}>
        {() => <div>Chart</div>}
      </PanelWrapper>
    );

    const fullscreenBtn = screen.getByRole("button", {
      name: "Fullscreen Request Latency",
    });
    expect(fullscreenBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(fullscreenBtn);
    expect(
      screen.getByRole("button", { name: "Fullscreen Request Latency" }).getAttribute("aria-pressed")
    ).toBe("true");

    const actionsBtn = screen.getByRole("button", {
      name: "Request Latency actions",
    });
    expect(actionsBtn.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(actionsBtn);
    expect(actionsBtn.getAttribute("aria-expanded")).toBe("true");
  });

  it("associates labels in VariableBar for both select and textbox variables", () => {
    render(
      <VariableBar
        variables={[
          { id: "v1", name: "service", label: "Service", type: "custom", options: ["api", "web"], includeAll: true },
          { id: "v2", name: "search", label: "Search", type: "textbox", defaultValue: "" },
        ]}
      />
    );

    const serviceSelect = screen.getByLabelText("Service:");
    expect(serviceSelect.tagName).toBe("SELECT");

    const searchInput = screen.getByLabelText("Search:");
    expect(searchInput.tagName).toBe("INPUT");
  });

  it("exposes accessible names and toggle states in LiveTailView", () => {
    render(
      <MemoryRouter>
        <LiveTailView />
      </MemoryRouter>
    );

    const pauseBtn = screen.getByRole("button", { name: "Pause Stream" });
    expect(pauseBtn.getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(pauseBtn);
    const resumeBtn = screen.getByRole("button", { name: "Resume Stream" });
    expect(resumeBtn.getAttribute("aria-pressed")).toBeNull();

    const autoScrollBtn = screen.getByRole("button", { name: "Auto-Scroll" });
    expect(autoScrollBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(autoScrollBtn);
    expect(autoScrollBtn.getAttribute("aria-pressed")).toBe("false");

    expect(screen.getByLabelText("Buffer capacity").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Regex search filter").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Highlight keyword").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Filter by service").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Filter by level").tagName).toBe("SELECT");
  });

  it("associates labels and names edit/delete buttons in QueriesPage", () => {
    useSavedQueriesStore.setState({
      queries: [
        {
          id: "sq-1",
          name: "Recent Errors",
          title: "Recent Errors",
          description: "",
          query: 'from events | where level = "error" | limit 10',
          tags: [],
          viewMode: "table",
          createdAt: "2026-01-01T12:00:00Z",
          updatedAt: "2026-01-01T12:00:00Z",
        },
      ],
    });
    renderWithQueryClient(<QueriesPage />);

    expect(screen.getByLabelText("Filter saved queries").tagName).toBe("INPUT");
    expect(screen.getByRole("button", { name: "Edit Recent Errors" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete Recent Errors" })).toBeTruthy();
  });

  it("associates all form fields, database radios, and 12 toggles in SettingsPage", async () => {
    render(
      <MemoryRouter>
        <ThemeProvider>
          <SettingsPage />
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(screen.getByLabelText("Collector HTTP URL").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Scoped Collector Tenancy").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Cortex HTTP URL").tagName).toBe("INPUT");
    expect(screen.getByLabelText("WebSocket Stream URL").tagName).toBe("INPUT");
    expect(screen.getByLabelText("API Token / Bearer Key").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Cortex API Token (separate trust domain)").tagName).toBe("INPUT");

    // 12 toggle buttons across Target Environment (4), Theme (3), and Auto-Refresh Interval (5)
    const groups = screen.getAllByRole("group");
    expect(groups).toHaveLength(3);
    const pressedButtons = groups.flatMap((g) =>
      Array.from(g.querySelectorAll("button[aria-pressed]"))
    );
    expect(pressedButtons).toHaveLength(12);

    // Database connection radios
    const primaryRadio = await screen.findByRole("radio", { name: "primary-duckdb" });
    expect(primaryRadio.tagName).toBe("INPUT");
    const analyticsRadio = await screen.findByRole("radio", { name: "analytics-ch" });
    expect(analyticsRadio.tagName).toBe("INPUT");
  });

  it("associates controls, icon buttons, and mode toggles in VisualQueryBuilder", () => {
    render(
      <VisualQueryBuilder
        initialQuery={'from events | where service = "api" | limit 50'}
        onApply={() => {}}
      />
    );

    expect(screen.getByLabelText("Data Source").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Time Window").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Limit").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Filter 1 field").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Filter 1 operator").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Filter 1 value").tagName).toBe("INPUT");
    expect(screen.getByRole("button", { name: "Remove filter 1" })).toBeTruthy();

    const rawBtn = screen.getByRole("button", { name: "Raw Event Stream" });
    const aggBtn = screen.getByRole("button", { name: "Summarize & Aggregate" });
    expect(rawBtn.getAttribute("aria-pressed")).toBe("true");
    expect(aggBtn.getAttribute("aria-pressed")).toBe("false");

    expect(screen.getByLabelText("Sort by:").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Sort direction").tagName).toBe("SELECT");

    fireEvent.click(aggBtn);
    expect(aggBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Group By Field").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Time Bucket").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Enable time bucket").tagName).toBe("INPUT");
  });

  it("associates controls and 10 visualization toggles in PanelEditorModal", () => {
    const panel: Panel = {
      id: "p1",
      title: "Latency",
      type: "timeseries",
      query: "from events | limit 10",
      position: { x: 0, y: 0, w: 6, h: 4 },
    };

    render(
      <PanelEditorModal
        panel={panel}
        open
        onOpenChange={() => {}}
        onSave={() => {}}
      />
    );

    expect(screen.getByLabelText("Panel Title").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Description / Subtitle").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Unit").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Color Palette").tagName).toBe("SELECT");

    const vizGroup = screen.getByRole("group", { name: "Visualization Type" });
    const vizButtons = vizGroup.querySelectorAll("button[aria-pressed]");
    expect(vizButtons).toHaveLength(10);
    expect(
      screen.getByRole("button", { name: "Time Series" }).getAttribute("aria-pressed")
    ).toBe("true");
  });

  it("exposes accessible disclosure button and search input in ErrorsPage", async () => {
    renderWithQueryClient(<ErrorsPage />);

    expect(screen.getByLabelText("Search error signatures").tagName).toBe("INPUT");
    const disclosureBtn = await screen.findByRole("button", {
      name: /TimeoutError/,
      expanded: false,
    });
    expect(disclosureBtn.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(disclosureBtn);
    expect(disclosureBtn.getAttribute("aria-expanded")).toBe("true");
  });

  it("exposes accessible span toggle and critical path toggle in TraceWaterfall", () => {
    const childSpan = {
      id: "span-2",
      span_id: "span-2",
      parent_span_id: "span-1",
      trace_id: "trace-1",
      name: "db.query",
      service: "postgres",
      level: "info",
      kind: "client",
      outcome: "ok",
      timestamp: "2026-01-01T12:00:00.010Z",
      service_color: "#10b981",
      start_offset_ms: 10,
      duration_ms: 40,
      depth: 1,
      is_critical_path: true,
      checkpoints: [],
      process: [],
      children: [],
    };
    const rootSpan = {
      id: "span-1",
      span_id: "span-1",
      trace_id: "trace-1",
      name: "GET /checkout",
      service: "api",
      level: "info",
      kind: "server",
      outcome: "ok",
      timestamp: "2026-01-01T12:00:00.000Z",
      service_color: "#3b82f6",
      start_offset_ms: 0,
      duration_ms: 100,
      depth: 0,
      is_critical_path: true,
      checkpoints: [],
      process: [],
      children: [childSpan],
    };
    const traceTree: TraceTree = {
      trace_id: "trace-1",
      root_spans: [rootSpan],
      all_spans: [rootSpan, childSpan],
      total_duration_ms: 100,
      span_count: 2,
      service_count: 2,
      error_count: 0,
      services: [
        { service: "api", color: "#3b82f6", span_count: 1, duration_ms: 100 },
        { service: "postgres", color: "#10b981", span_count: 1, duration_ms: 40 },
      ],
      critical_path_ids: ["span-1", "span-2"],
    };

    render(<TraceWaterfall traceTree={traceTree} onSelectSpan={() => {}} />);

    const spanToggle = screen.getByRole("button", {
      name: "Collapse GET /checkout child spans",
    });
    expect(spanToggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(spanToggle);
    const expandToggle = screen.getByRole("button", {
      name: "Expand GET /checkout child spans",
    });
    expect(expandToggle.getAttribute("aria-expanded")).toBe("false");

    const criticalBtn = screen.getByRole("button", { name: "Critical Path" });
    expect(criticalBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(criticalBtn);
    expect(criticalBtn.getAttribute("aria-pressed")).toBe("false");
  });
});
