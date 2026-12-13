// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CardTitle } from "@/components/ui/card";
import {
  SortableTableHead,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DataTable } from "@/components/data/DataTable";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { FacetSidebar } from "@/components/explorer/FacetSidebar";
import { TraceWaterfall } from "@/components/traces/TraceWaterfall";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { JsonViewer } from "@/components/common/JsonViewer";
import { buildTraceTree } from "@/lib/traces/trace-builder";

afterEach(cleanup);

describe("tabs accessibility", () => {
  it("exposes tablist/tab/tabpanel roles with wired ids and roving tabindex", () => {
    const { container } = render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel A</TabsContent>
        <TabsContent value="b">Panel B</TabsContent>
      </Tabs>
    );

    const html = container.innerHTML;
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');

    const ids = new Set(Array.from(html.matchAll(/ id="([^"]+)"/g), (m) => m[1]));
    expect(ids.size).toBeGreaterThan(0);
    for (const match of html.matchAll(/aria-controls="([^"]+)"/g)) {
      expect(ids.has(match[1])).toBe(true);
    }
    for (const match of html.matchAll(/aria-labelledby="([^"]+)"/g)) {
      expect(ids.has(match[1])).toBe(true);
    }

    // Roving tabindex: only the selected tab is in the tab sequence;
    // the active tabpanel is also focusable.
    expect(html.match(/tabindex="0"/g)).toHaveLength(2);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(1);
  });
});

describe("time range picker accessibility", () => {
  it("exposes a combobox linked to a listbox", () => {
    const html = renderToStaticMarkup(
      <TimeRangePicker value="1h" onChange={() => {}} />
    );

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("aria-controls=");
    expect(html).toContain("Last 1h");
  });
});

describe("json viewer accessibility", () => {
  it("uses real buttons for expanders with aria-expanded", () => {
    const html = renderToStaticMarkup(
      <JsonViewer data={{ items: [1, 2], nested: { a: 1 } }} />
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Toggle items"');
    expect(html).toContain('aria-label="Toggle nested"');
    expect((html.match(/<button/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("reports collapsed state when expanded is false", () => {
    const html = renderToStaticMarkup(
      <JsonViewer data={{ nested: { a: 1 } }} expanded={false} />
    );
    expect(html).toContain('aria-expanded="false"');
  });
});

describe("table primitives accessibility", () => {
  it("makes the Table scroll wrapper focusable and sets default scope='col' on TableHead", () => {
    const html = renderToStaticMarkup(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Service</TableHead>
            <TableHead scope="row">Override</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>api</TableCell>
            <TableCell>ok</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );

    expect(html).toContain('tabindex="0"');
    expect(html).toContain('scope="col"');
    expect(html).toContain('scope="row"');
  });

  it("renders SortableTableHead with aria-sort and an inner button", () => {
    const onSort = vi.fn();
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead sortDirection="asc" onSort={onSort}>
              Timestamp
            </SortableTableHead>
            <SortableTableHead sortDirection="desc" onSort={onSort}>
              Duration
            </SortableTableHead>
            <SortableTableHead sortDirection={false} onSort={onSort}>
              Service
            </SortableTableHead>
            <SortableTableHead sortable={false}>
              Actions
            </SortableTableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );

    const headers = screen.getAllByRole("columnheader");
    expect(headers[0].getAttribute("aria-sort")).toBe("ascending");
    expect(headers[1].getAttribute("aria-sort")).toBe("descending");
    expect(headers[2].getAttribute("aria-sort")).toBe("none");
    expect(headers[3].getAttribute("aria-sort")).toBeNull();

    const tsButton = screen.getByRole("button", { name: "Timestamp" });
    expect(tsButton.getAttribute("type")).toBe("button");
    fireEvent.click(tsButton);
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("updates aria-sort in DataTable when activating sortable header buttons", () => {
    render(
      <DataTable
        data={[{ name: "alpha" }, { name: "beta" }]}
        columns={[{ id: "name", accessorKey: "name", header: "Name" }]}
      />
    );

    const header = screen.getByRole("columnheader");
    expect(header.getAttribute("scope")).toBe("col");
    expect(header.getAttribute("aria-sort")).toBe("none");

    const sortButton = screen.getByRole("button", { name: "Name" });
    fireEvent.click(sortButton);
    expect(header.getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(sortButton);
    expect(header.getAttribute("aria-sort")).toBe("descending");
  });

  it("supports keyboard row activation in EventDataGrid without firing on nested checkbox Space", () => {
    const onSelectEvent = vi.fn();
    const onToggleDiffSelect = vi.fn();
    const events = [
      {
        event_id: "evt-1",
        timestamp: "2026-12-11T10:00:00Z",
        service: "checkout",
        level: "info",
        event: "order.created",
      },
    ];

    render(
      <EventDataGrid
        events={events}
        onSelectEvent={onSelectEvent}
        onToggleDiffSelect={onToggleDiffSelect}
      />
    );

    // Sortable headers use aria-sort and inner buttons
    const timestampHeader = screen.getByRole("button", { name: "timestamp" }).closest("th");
    expect(timestampHeader?.getAttribute("aria-sort")).toBe("descending");

    // Focused row activates on Enter and Space
    const dataRows = screen.getAllByRole("row").slice(1);
    expect(dataRows[0].getAttribute("tabindex")).toBe("0");

    fireEvent.keyDown(dataRows[0], { key: "Enter" });
    expect(onSelectEvent).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dataRows[0], { key: " " });
    expect(onSelectEvent).toHaveBeenCalledTimes(2);

    // Pressing Space on the nested diff checkbox must NOT activate the row
    const checkbox = screen.getByRole("checkbox", { name: "Select event for diff" });
    fireEvent.keyDown(checkbox, { key: " " });
    expect(onSelectEvent).toHaveBeenCalledTimes(2);
  });
});

describe("accordion and trace waterfall semantic controls", () => {
  it("renders FacetSidebar headers as native accordion buttons with sibling action buttons", () => {
    const onGroupBy = vi.fn();
    const onTogglePinFacet = vi.fn();
    render(
      <FacetSidebar
        events={[{ service: "checkout", level: "error" }]}
        onAddFilter={() => {}}
        onGroupBy={onGroupBy}
        onTogglePinFacet={onTogglePinFacet}
      />
    );

    const serviceToggle = screen.getByRole("button", { name: "service" });
    expect(serviceToggle.getAttribute("type")).toBe("button");
    expect(serviceToggle.getAttribute("aria-expanded")).toBe("true");
    // No nested buttons inside the accordion trigger
    expect(serviceToggle.querySelector("button")).toBeNull();

    fireEvent.click(serviceToggle);
    expect(serviceToggle.getAttribute("aria-expanded")).toBe("false");

    const groupByBtn = screen.getByRole("button", { name: "Group by service" });
    fireEvent.click(groupByBtn);
    expect(onGroupBy).toHaveBeenCalledWith("service");
  });

  it("renders TraceWaterfall collapse and span-selection buttons as siblings without nesting", () => {
    const onSelectSpan = vi.fn();
    const traceTree = buildTraceTree([
      {
        event_id: "span-root",
        span_id: "span-root",
        trace_id: "tr-1",
        event: "POST /checkout",
        service: "api",
        timestamp: "2026-12-11T10:00:00.000Z",
        duration_ms: 100,
        level: "info",
      },
      {
        event_id: "span-child",
        span_id: "span-child",
        parent_span_id: "span-root",
        trace_id: "tr-1",
        event: "db.query",
        service: "postgres",
        timestamp: "2026-12-11T10:00:00.010Z",
        duration_ms: 30,
        level: "info",
      },
    ]);
    const rootSpan = traceTree.root_spans[0];

    const { container } = render(
      <MemoryRouter>
        <TraceWaterfall traceTree={traceTree} onSelectSpan={onSelectSpan} />
      </MemoryRouter>
    );

    // Zero nested buttons anywhere in TraceWaterfall
    expect(container.querySelector("button button")).toBeNull();

    const collapseBtn = screen.getByRole("button", { name: `Collapse ${rootSpan.name} child spans` });
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapseBtn);
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("false");
    expect(onSelectSpan).not.toHaveBeenCalled();

    const selectBtn = screen.getByText(rootSpan.name).closest("button");
    expect(selectBtn).not.toBeNull();
    fireEvent.click(selectBtn!);
    expect(onSelectSpan).toHaveBeenCalledWith(rootSpan);
  });
});

describe("card title heading polymorphism", () => {
  it("defaults to h3 and renders the requested heading level while preserving base classes", () => {
    const defaultHtml = renderToStaticMarkup(<CardTitle>Default Card</CardTitle>);
    expect(defaultHtml).toMatch(/^<h3 class="[^"]*text-sm font-semibold[^"]*">Default Card<\/h3>$/);

    const h2Html = renderToStaticMarkup(
      <CardTitle as="h2" className="text-base">
        Section Card
      </CardTitle>
    );
    expect(h2Html).toMatch(/^<h2 class="[^"]*text-base[^"]*">Section Card<\/h2>$/);

    const h4Html = renderToStaticMarkup(<CardTitle as="h4">Nested Card</CardTitle>);
    expect(h4Html).toMatch(/^<h4 class="[^"]*">Nested Card<\/h4>$/);
  });
});
