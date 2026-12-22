// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventDataGrid, getEventRowId, getStableRowKey } from "@/components/explorer/EventDataGrid";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("EventDataGrid copy-success feedback id", () => {
  it("uses the row index as a stable id when the event has no event_id", () => {
    const event = { service: "checkout", message: "no id here" };

    // The rendered row id and the id set by the copy handler are both derived
    // from this helper, so they must agree for id-less events.
    expect(getEventRowId(event, 3)).toBe("3");
    expect(getEventRowId(event, 3)).toBe(getEventRowId(event, 3));
  });

  it("does not depend on Math.random for id-less events", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.123456789);
    try {
      const event = { service: "payments" };
      // Previously copyEventJson used `String(event.event_id || Math.random())`,
      // which could never equal the rendered `String(evt.event_id || idx)`.
      expect(getEventRowId(event, 7)).toBe("7");
    } finally {
      random.mockRestore();
    }
  });

  it("prefers a real event_id when one is present", () => {
    expect(getEventRowId({ event_id: "evt-42" }, 1)).toBe("evt-42");
  });
});

describe("EventDataGrid copy-success timer", () => {
  it("keeps the later copy indicated for its full 1500ms interval", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    const { container } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );
    const copyButton = screen.getByTitle("Copy JSON");
    const isCopied = () => container.querySelector(".lucide-check") !== null;

    await act(async () => {
      fireEvent.click(copyButton);
    });
    expect(isCopied()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(isCopied()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(999);
    });
    expect(isCopied()).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(isCopied()).toBe(false);
  });

  it("clears a pending reset timer on unmount", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByTitle("Copy JSON"));
    });
    const clearCallsBeforeUnmount = clearTimeoutSpy.mock.calls.length;

    unmount();
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearCallsBeforeUnmount);
  });

  it("ignores a stale clipboard write that resolves after a newer copy", async () => {
    vi.useFakeTimers();
    let resolveFirstWrite!: () => void;
    const writeText = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstWrite = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { container } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );
    const copyButton = screen.getByTitle("Copy JSON");

    await act(async () => {
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
      resolveFirstWrite();
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(container.querySelector(".lucide-check")).toBeNull();
  });
});

describe("EventDataGrid inline cell filters", () => {
  it("invokes onFilterByValue with include and exclude operators without selecting the row", () => {
    const onSelectEvent = vi.fn();
    const onFilterByValue = vi.fn();

    render(
      createElement(EventDataGrid, {
        events: [
          {
            event_id: "evt-1",
            timestamp: "2026-12-11T14:22:09.412Z",
            service: "checkout-api",
            level: "error",
            status_code: 500,
            attrs: { nested: true },
          },
        ],
        columns: ["service", "status_code", "attrs"],
        onSelectEvent,
        onFilterByValue,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Include service = checkout-api" }));
    expect(onFilterByValue).toHaveBeenCalledWith("service", "=", "checkout-api");
    expect(onSelectEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Exclude status_code != 500" }));
    expect(onFilterByValue).toHaveBeenCalledWith("status_code", "!=", "500");
    expect(onSelectEvent).not.toHaveBeenCalled();

    // Non-scalar object columns must not render filter buttons
    expect(screen.queryByRole("button", { name: /Include attrs/ })).toBeNull();

    // Clicking the row itself still selects the event
    fireEvent.click(screen.getByText("checkout-api").closest("tr")!);
    expect(onSelectEvent).toHaveBeenCalledTimes(1);
  });
});

describe("EventDataGrid schema-change column and sort syncing", () => {
  it("reconciles visibleColumns and sortColumn when providedColumns switches to an aggregation schema", () => {
    const rawEvents = [
      {
        event_id: "evt-1",
        timestamp: "2026-01-01T00:00:00Z",
        service: "checkout-api",
        level: "error",
        status_code: 500,
      },
    ];
    const aggEvents = [
      {
        service: "checkout-api",
        status_code: 500,
        event_count: 412,
        p95_ms: 1420,
      },
    ];

    const { rerender, container } = render(
      createElement(EventDataGrid, {
        events: rawEvents,
        columns: ["timestamp", "service", "level", "status_code"],
        onSelectEvent: () => {},
      }),
    );

    const getHeaderLabels = () =>
      Array.from(container.querySelectorAll("thead th button")).map((b) =>
        b.textContent?.trim(),
      );

    expect(getHeaderLabels()).toEqual(["timestamp", "service", "level", "status_code"]);
    expect(screen.getByText("Columns (4 of 4)")).toBeTruthy();

    rerender(
      createElement(EventDataGrid, {
        events: aggEvents,
        columns: ["service", "status_code", "event_count", "p95_ms"],
        onSelectEvent: () => {},
      }),
    );

    expect(getHeaderLabels()).toEqual(["service", "status_code", "event_count", "p95_ms"]);
    expect(screen.getByText("Columns (4 of 4)")).toBeTruthy();
    expect(screen.getByText("412")).toBeTruthy();
    expect(screen.getByText("1420")).toBeTruthy();

    // Active sortColumn was "timestamp", which disappeared, so it falls back to the first column ("service")
    const serviceHeader = container.querySelector("thead th[aria-sort='descending']");
    expect(serviceHeader?.textContent?.trim()).toBe("service");
  });

  it("resets to the first 8 columns when switching to a completely disjoint schema", () => {
    const { rerender, container } = render(
      createElement(EventDataGrid, {
        events: [{ timestamp: "2026-01-01T00:00:00Z", service: "api" }],
        columns: ["timestamp", "service"],
        onSelectEvent: () => {},
      }),
    );

    const disjointCols = [
      "col_1",
      "col_2",
      "col_3",
      "col_4",
      "col_5",
      "col_6",
      "col_7",
      "col_8",
      "col_9",
      "col_10",
    ];
    rerender(
      createElement(EventDataGrid, {
        events: [
          {
            col_1: "a",
            col_2: "b",
            col_3: "c",
            col_4: "d",
            col_5: "e",
            col_6: "f",
            col_7: "g",
            col_8: "h",
            col_9: "i",
            col_10: "j",
          },
        ],
        columns: disjointCols,
        onSelectEvent: () => {},
      }),
    );

    const headers = Array.from(container.querySelectorAll("thead th button")).map((b) =>
      b.textContent?.trim(),
    );
    expect(headers).toEqual(disjointCols.slice(0, 8));
    expect(screen.getByText("Columns (8 of 10)")).toBeTruthy();
  });
});

describe("EventDataGrid active sort indicators and aria-sort", () => {
  it("renders aria-sort and directional icons on sortable column buttons", () => {
    const events = [
      { service: "auth", event_count: 10 },
      { service: "checkout", event_count: 50 },
    ];
    const { container } = render(
      createElement(EventDataGrid, {
        events,
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
      }),
    );

    const sortableHeaders = Array.from(
      container.querySelectorAll("thead th[aria-sort]"),
    );
    expect(sortableHeaders).toHaveLength(2);

    // Initially sorted descending by first column ("service") since "timestamp" is absent
    expect(sortableHeaders[0].getAttribute("aria-sort")).toBe("descending");
    expect(sortableHeaders[0].querySelector(".lucide-arrow-down")).not.toBeNull();
    expect(sortableHeaders[1].getAttribute("aria-sort")).toBe("none");
    expect(sortableHeaders[1].querySelector(".lucide-arrow-up-down")).not.toBeNull();

    // Click event_count button -> sorts descending by event_count
    const countButton = sortableHeaders[1].querySelector("button")!;
    fireEvent.click(countButton);

    expect(sortableHeaders[0].getAttribute("aria-sort")).toBe("none");
    expect(sortableHeaders[0].querySelector(".lucide-arrow-up-down")).not.toBeNull();
    expect(sortableHeaders[1].getAttribute("aria-sort")).toBe("descending");
    expect(sortableHeaders[1].querySelector(".lucide-arrow-down")).not.toBeNull();

    // Click event_count button again -> toggles to ascending
    fireEvent.click(countButton);
    expect(sortableHeaders[1].getAttribute("aria-sort")).toBe("ascending");
    expect(sortableHeaders[1].querySelector(".lucide-arrow-up")).not.toBeNull();
  });
});

describe("EventDataGrid virtualization", () => {
  it("virtualizes 1,000 rows in a single scroll container and updates window on scroll", () => {
    const events = Array.from({ length: 1000 }, (_, i) => ({
      event_id: `evt-${i}`,
      service: `svc-${i}`,
      event_count: 1000 - i,
    }));

    const { container } = render(
      createElement(EventDataGrid, {
        events,
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
      }),
    );

    // Single overflow-auto container directly wrapping native <table>
    const overflowDivs = container.querySelectorAll("div.overflow-auto");
    expect(overflowDivs).toHaveLength(1);
    const scrollContainer = overflowDivs[0] as HTMLDivElement;
    expect(scrollContainer.firstElementChild?.tagName).toBe("TABLE");

    // Even with jsdom clientHeight === 0, an initial slice renders (far fewer than 1,000 rows)
    const initialRows = container.querySelectorAll("tbody tr[data-row-index]");
    expect(initialRows.length).toBeGreaterThan(0);
    expect(initialRows.length).toBeLessThan(60);
    expect(container.querySelector("tr[data-spacer='top']")).toBeNull();
    expect(container.querySelector("tr[data-spacer='bottom']")).not.toBeNull();

    // Scroll to the middle of the list (~row 500 at 36px per row = 18000px)
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      writable: true,
      value: 18000,
    });
    fireEvent.scroll(scrollContainer);

    const scrolledRows = Array.from(
      container.querySelectorAll("tbody tr[data-row-index]"),
    );
    expect(scrolledRows.length).toBeGreaterThan(0);
    expect(scrolledRows.length).toBeLessThan(60);
    const firstRenderedIndex = Number(
      scrolledRows[0].getAttribute("data-row-index"),
    );
    expect(firstRenderedIndex).toBeGreaterThan(450);
    expect(container.querySelector("tr[data-spacer='top']")).not.toBeNull();
    expect(container.querySelector("tr[data-spacer='bottom']")).not.toBeNull();
  });
});

describe("EventDataGrid keyboard row navigation", () => {
  it("supports j/k, Arrow keys, Home/End, Enter/Space, ignores child controls, and shows shortcut hint", () => {
    const onSelectEvent = vi.fn();
    const onToggleDiffSelect = vi.fn();
    const events = [
      { event_id: "evt-0", service: "svc-0", event_count: 300 },
      { event_id: "evt-1", service: "svc-1", event_count: 200 },
      { event_id: "evt-2", service: "svc-2", event_count: 100 },
    ];

    const { container, rerender } = render(
      createElement(EventDataGrid, {
        events,
        columns: ["service", "event_count"],
        onSelectEvent,
        onToggleDiffSelect,
      }),
    );

    // Compact action bar hint is present
    expect(screen.getByText("j/k")).toBeTruthy();
    expect(screen.getByText("Enter")).toBeTruthy();

    const getRows = () =>
      Array.from(
        container.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row-index]"),
      );

    // Row 0 starts with roving tabIndex 0
    expect(getRows()[0].tabIndex).toBe(0);
    expect(getRows()[1].tabIndex).toBe(-1);

    // Navigate down with 'j'
    fireEvent.keyDown(getRows()[0], { key: "j" });
    expect(getRows()[1].tabIndex).toBe(0);
    expect(getRows()[1].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(getRows()[1]);

    // Navigate down with ArrowDown
    fireEvent.keyDown(getRows()[1], { key: "ArrowDown" });
    expect(getRows()[2].tabIndex).toBe(0);
    expect(document.activeElement).toBe(getRows()[2]);

    // Navigate up with 'k'
    fireEvent.keyDown(getRows()[2], { key: "k" });
    expect(getRows()[1].tabIndex).toBe(0);
    expect(document.activeElement).toBe(getRows()[1]);

    // Navigate to first with Home, last with End
    fireEvent.keyDown(getRows()[1], { key: "Home" });
    expect(getRows()[0].tabIndex).toBe(0);
    fireEvent.keyDown(getRows()[0], { key: "End" });
    expect(getRows()[2].tabIndex).toBe(0);

    // Press Enter on focused row invokes onSelectEvent with that row's event
    // (sorted descending by "service", so row 2 is svc-0 / evt-0)
    fireEvent.keyDown(getRows()[2], { key: "Enter" });
    expect(onSelectEvent).toHaveBeenCalledTimes(1);
    expect(onSelectEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ event_id: "evt-0" }),
    );

    // Press Space on focused row also invokes onSelectEvent
    fireEvent.keyDown(getRows()[2], { key: " " });
    expect(onSelectEvent).toHaveBeenCalledTimes(2);

    // Key events from child buttons or checkboxes are ignored by row handler
    const firstRowCopyBtn = getRows()[0].querySelector("button[title='Copy JSON']")!;
    fireEvent.keyDown(firstRowCopyBtn, { key: "Enter" });
    const firstRowCheckbox = getRows()[0].querySelector("input[type='checkbox']")!;
    fireEvent.keyDown(firstRowCheckbox, { key: " " });
    expect(onSelectEvent).toHaveBeenCalledTimes(2);

    // Shrinking events below focusedIndex clamps focusedIndex to the new last row
    rerender(
      createElement(EventDataGrid, {
        events: [events[0]],
        columns: ["service", "event_count"],
        onSelectEvent,
        onToggleDiffSelect,
      }),
    );
    expect(getRows()).toHaveLength(1);
    expect(getRows()[0].tabIndex).toBe(0);

    // Empty events renders centered empty state spanning all columns
    rerender(
      createElement(EventDataGrid, {
        events: [],
        columns: ["service", "event_count"],
        onSelectEvent,
        onToggleDiffSelect,
      }),
    );
    const emptyCell = screen.getByText("No events found matching current query.");
    expect(emptyCell.getAttribute("colspan")).toBe("4"); // 2 columns + diff checkbox + Actions
  });
});

describe("EventDataGrid click-to-filter cell popover", () => {
  it("opens a cell popover with Include, Exclude, Group by, and Copy without triggering row selection", async () => {
    const onSelectEvent = vi.fn();
    const onFilterByValue = vi.fn();
    const onGroupBy = vi.fn();
    const onViewTrace = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      createElement(EventDataGrid, {
        events: [
          {
            event_id: "evt-1",
            service: "checkout-api",
            status_code: 502,
            trace_id: "tr_4a19e7b29999",
            attrs: { env: "prod" },
            tags: ["a", "b"],
            route: null,
          },
        ],
        columns: ["service", "status_code", "trace_id", "attrs", "tags", "route"],
        onSelectEvent,
        onFilterByValue,
        onGroupBy,
        onViewTrace,
      }),
    );

    // Click the 502 status_code cell trigger
    const statusTrigger = screen.getByLabelText("Filter actions for status_code 502");
    fireEvent.click(statusTrigger);
    expect(onSelectEvent).not.toHaveBeenCalled();

    // Click Include
    fireEvent.click(screen.getByText(/status_code = 502/));
    expect(onFilterByValue).toHaveBeenCalledWith("status_code", "=", "502");
    expect(onSelectEvent).not.toHaveBeenCalled();

    // Re-open and click Exclude
    fireEvent.click(statusTrigger);
    fireEvent.click(screen.getByText(/status_code != 502/));
    expect(onFilterByValue).toHaveBeenCalledWith("status_code", "!=", "502");

    // Re-open and click Group by
    fireEvent.click(statusTrigger);
    fireEvent.click(screen.getByText("Group by status_code"));
    expect(onGroupBy).toHaveBeenCalledWith("status_code");

    // Re-open and click Copy value
    fireEvent.click(statusTrigger);
    await act(async () => {
      fireEvent.click(screen.getByText("Copy value"));
    });
    expect(writeText).toHaveBeenCalledWith("502");

    // Trace waterfall button still triggers onViewTrace without row selection
    fireEvent.click(screen.getByTitle("View Trace Waterfall"));
    expect(onViewTrace).toHaveBeenCalledWith("tr_4a19e7b29999");
    expect(onSelectEvent).not.toHaveBeenCalled();

    // Null, object, and array cells do NOT render filter triggers
    expect(screen.queryByLabelText(/Filter actions for attrs/)).toBeNull();
    expect(screen.queryByLabelText(/Filter actions for tags/)).toBeNull();
    expect(screen.queryByLabelText(/Filter actions for route/)).toBeNull();

    // Clicking the inspect button / row still selects the event
    fireEvent.click(screen.getByTitle("Inspect Event"));
    expect(onSelectEvent).toHaveBeenCalledTimes(1);
  });
});

describe("EventDataGrid schema sync, overrides, sort fallback, and diff keys", () => {
  const getHeaderLabels = (container: HTMLElement) =>
    Array.from(container.querySelectorAll("thead th"))
      .map((th) => th.textContent?.trim() ?? "")
      .filter((label) => label !== "#" && label !== "Actions");

  it("syncs visible columns when transitioning from empty load to canonical, err-rate-service, and latency-timeseries schemas", () => {
    const { container, rerender } = render(
      createElement(EventDataGrid, {
        events: [],
        columns: [],
        onSelectEvent: () => {},
      }),
    );

    // Canonical query result
    rerender(
      createElement(EventDataGrid, {
        events: [
          {
            event_id: "evt-1",
            timestamp: "2026-12-11T10:00:00Z",
            service: "checkout",
            level: "error",
            event: "checkout.failed",
            duration_ms: 210,
            status_code: 500,
            route: "/api/v1/checkout",
            trace_id: "trace-1",
            host: "node-1",
          },
        ],
        columns: [
          "event_id",
          "timestamp",
          "service",
          "level",
          "event",
          "duration_ms",
          "status_code",
          "route",
          "trace_id",
          "host",
        ],
        onSelectEvent: () => {},
      }),
    );
    expect(getHeaderLabels(container)).toEqual([
      "timestamp",
      "service",
      "level",
      "event",
      "duration_ms",
      "status_code",
      "route",
      "trace_id",
    ]);

    // err-rate-service preset
    rerender(
      createElement(EventDataGrid, {
        events: [
          { service: "checkout", event_count: 42 },
          { service: "payments", event_count: 15 },
        ],
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
      }),
    );
    expect(getHeaderLabels(container)).toEqual(["service", "event_count"]);

    // latency-timeseries preset
    rerender(
      createElement(EventDataGrid, {
        events: [
          {
            bin: "2026-12-11T10:00:00Z",
            p50_duration_ms: 48.2,
            p95_duration_ms: 312.5,
            p99_duration_ms: 510.1,
          },
        ],
        columns: ["bin", "p50_duration_ms", "p95_duration_ms", "p99_duration_ms"],
        onSelectEvent: () => {},
      }),
    );
    expect(getHeaderLabels(container)).toEqual([
      "bin",
      "p50_duration_ms",
      "p95_duration_ms",
      "p99_duration_ms",
    ]);
  });

  it("retains column overrides across same-schema re-runs, supports Reset columns, and resets on schema change", () => {
    const schemaA = ["route", "event_count", "p50_duration_ms", "p95_duration_ms"];
    const { container, rerender } = render(
      createElement(EventDataGrid, {
        events: [
          { route: "/api/v1/checkout", event_count: 1482, p50_duration_ms: 48.2, p95_duration_ms: 312.5 },
        ],
        columns: schemaA,
        onSelectEvent: () => {},
      }),
    );

    expect(getHeaderLabels(container)).toEqual(schemaA);

    // Open Columns dropdown and hide p50_duration_ms
    fireEvent.click(screen.getByRole("button", { name: /Columns \(4 of 4\)/ }));
    expect(screen.queryByRole("menuitem", { name: "Reset columns" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "p50_duration_ms" }));

    expect(getHeaderLabels(container)).toEqual(["route", "event_count", "p95_duration_ms"]);

    // Re-run with the same schema -> override is preserved
    rerender(
      createElement(EventDataGrid, {
        events: [
          { route: "/api/v1/orders", event_count: 940, p50_duration_ms: 31.0, p95_duration_ms: 184.7 },
        ],
        columns: [...schemaA],
        onSelectEvent: () => {},
      }),
    );
    expect(getHeaderLabels(container)).toEqual(["route", "event_count", "p95_duration_ms"]);

    // Open Columns dropdown if closed and click Reset columns
    if (!screen.queryByRole("menuitem", { name: "Reset columns" })) {
      fireEvent.click(screen.getByRole("button", { name: /Columns \(3 of 4\)/ }));
    }
    expect(screen.getByRole("menuitem", { name: "Reset columns" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset columns" }));
    expect(getHeaderLabels(container)).toEqual(schemaA);

    // Toggle again, then switch to a different schema -> resets to new schema defaults
    if (!screen.queryByRole("menuitem", { name: "p50_duration_ms" })) {
      fireEvent.click(screen.getByRole("button", { name: /Columns \(4 of 4\)/ }));
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "p50_duration_ms" }));
    expect(getHeaderLabels(container)).toEqual(["route", "event_count", "p95_duration_ms"]);

    rerender(
      createElement(EventDataGrid, {
        events: [{ service: "checkout", event_count: 10 }],
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
      }),
    );
    expect(getHeaderLabels(container)).toEqual(["service", "event_count"]);
  });

  it("falls back sortColumn to the first available column when timestamp is absent", () => {
    const { container } = render(
      createElement(EventDataGrid, {
        events: [
          { service: "alpha", event_count: 10 },
          { service: "zeta", event_count: 25 },
          { service: "beta", event_count: 5 },
        ],
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
      }),
    );

    const renderedServices = Array.from(container.querySelectorAll("tbody tr")).map(
      (tr) => tr.querySelectorAll("td")[0]?.textContent?.trim(),
    );
    // Default sort direction is desc on fallback first column ("service")
    expect(renderedServices).toEqual(["zeta", "beta", "alpha"]);
  });

  it("selects and toggles diff rows independently when event_id is absent", () => {
    const rows = [
      { service: "checkout", event_count: 42 },
      { service: "payments", event_count: 15 },
      { service: "orders", event_count: 8 },
    ];
    const onToggleDiffSelect = vi.fn();

    const { container } = render(
      createElement(EventDataGrid, {
        events: rows,
        columns: ["service", "event_count"],
        onSelectEvent: () => {},
        selectedEventId: getStableRowKey(rows[0]),
        selectedForDiff: [rows[0], rows[2]],
        onToggleDiffSelect,
      }),
    );

    const checkboxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]'),
    );
    expect(checkboxes).toHaveLength(3);
    // Sorted desc by "service": payments, orders, checkout
    expect(checkboxes[0].checked).toBe(false); // payments
    expect(checkboxes[1].checked).toBe(true); // orders
    expect(checkboxes[2].checked).toBe(true); // checkout

    fireEvent.click(checkboxes[0]);
    expect(onToggleDiffSelect).toHaveBeenCalledWith(rows[1]);
  });

  it("lazily serializes stable row keys only for visible rows on large nested datasets and caches them across scrolls and re-renders", () => {
    let nestedReads = 0;
    const readsByRow = new Map<number, number>();
    const makeRow = (i: number) => {
      const row: Record<string, unknown> = {
        service: `svc-${String(i).padStart(4, "0")}`,
        event_count: 1000 - i,
      };
      Object.defineProperty(row, "attrs", {
        enumerable: true,
        get() {
          nestedReads += 1;
          readsByRow.set(i, (readsByRow.get(i) ?? 0) + 1);
          return {
            idx: i,
            nested: { region: "us-east-1", tags: ["prod", `batch-${i % 10}`] },
          };
        },
      });
      return row;
    };
    const rows = Array.from({ length: 1000 }, (_, i) => makeRow(i));
    const selectedForDiff = [rows[0], rows[1]];
    const onSelectEvent = vi.fn();
    const onToggleDiffSelect = vi.fn();

    const { container, rerender } = render(
      createElement(EventDataGrid, {
        events: rows,
        columns: ["service", "event_count"],
        onSelectEvent,
        selectedForDiff,
        onToggleDiffSelect,
      }),
    );

    const initialRenderedRows = container.querySelectorAll("tbody tr[data-row-index]");
    expect(initialRenderedRows.length).toBeGreaterThan(0);
    expect(initialRenderedRows.length).toBeLessThan(50);

    // Initial render must only serialize the visible virtualized slice, never all 1,000 rows
    // (default desc sort on `service` puts rows[999..973] in the viewport and rows[500], rows[10] offscreen)
    const readsAfterInitialRender = nestedReads;
    expect(readsAfterInitialRender).toBeLessThanOrEqual(initialRenderedRows.length + selectedForDiff.length);
    expect(readsByRow.get(500) ?? 0).toBe(0);
    expect(readsByRow.get(10) ?? 0).toBe(0);

    // Scrolling to a new window serializes only newly exposed rows (still bounded, offscreen untouched)
    const scrollContainer = container.querySelector("div.overflow-auto") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    fireEvent.scroll(scrollContainer);
    const readsAfterScrollDown = nestedReads;
    const scrolledRenderedRows = container.querySelectorAll("tbody tr[data-row-index]");
    expect(readsAfterScrollDown - readsAfterInitialRender).toBeLessThanOrEqual(
      scrolledRenderedRows.length,
    );
    expect(readsByRow.get(500) ?? 0).toBe(0);

    // Scrolling back to already-visited rows must hit the cache with zero re-serialization
    scrollContainer.scrollTop = 0;
    fireEvent.scroll(scrollContainer);
    expect(nestedReads).toBe(readsAfterScrollDown);

    // Re-rendering with a changed selectedEventId (forcing render body to execute) must not re-serialize
    rerender(
      createElement(EventDataGrid, {
        events: rows,
        columns: ["service", "event_count"],
        onSelectEvent,
        selectedEventId: "non-matching-selection",
        selectedForDiff,
        onToggleDiffSelect,
      }),
    );
    expect(nestedReads).toBe(readsAfterScrollDown);
  });
});
