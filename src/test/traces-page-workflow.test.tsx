// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

const mockTraceRefetch = vi.fn();
const mockSearchRefetch = vi.fn();
const recordedQueries: string[] = [];

let traceErrorMode = false;
let searchErrorMode = false;

vi.mock("@/lib/hooks", () => ({
  useTraceEvents: (traceId: string) => {
    if (traceErrorMode) {
      return {
        isLoading: false,
        isError: true,
        error: new Error("collector timeout"),
        data: undefined,
        refetch: mockTraceRefetch,
      };
    }
    return {
      isLoading: false,
      isError: false,
      data: {
        rows: traceId
          ? [
              {
                span_id: "sp_root",
                event_id: "ev_root",
                trace_id: traceId,
                timestamp: "2025-01-01T00:00:00.000Z",
                service: "checkout",
                event: "POST /checkout",
                duration_ms: 200,
              },
              {
                span_id: "sp_child",
                parent_span_id: "sp_root",
                event_id: "ev_child",
                trace_id: traceId,
                timestamp: "2025-01-01T00:00:00.050Z",
                service: "payments",
                event: "POST /charge",
                duration_ms: 120,
                level: "error",
                status_code: 502,
              },
            ]
          : [],
      },
      refetch: mockTraceRefetch,
    };
  },
  useQueryEvents: (query: string) => {
    recordedQueries.push(query);
    if (query.includes("distinct service")) {
      return {
        isLoading: false,
        isError: false,
        data: { rows: [{ service: "checkout" }, { service: "payments" }] },
        refetch: vi.fn(),
      };
    }
    if (searchErrorMode) {
      return {
        isLoading: false,
        isError: true,
        error: new Error("search failed"),
        data: undefined,
        refetch: mockSearchRefetch,
      };
    }
    return {
      isLoading: false,
      isError: false,
      data: {
        rows: [
          {
            trace_id: "tr_checkout_123456",
            service: "checkout",
            max_duration_ms: 482,
            event_count: 14,
          },
        ],
      },
      refetch: mockSearchRefetch,
    };
  },
}));

import TracesPage from "@/pages/traces";

function LocationDisplay() {
  const loc = useLocation();
  return <output data-testid="current-url">{`${loc.pathname}${loc.search}`}</output>;
}

beforeEach(() => {
  traceErrorMode = false;
  searchErrorMode = false;
  recordedQueries.length = 0;
  mockTraceRefetch.mockReset();
  mockSearchRefetch.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

afterEach(cleanup);

describe("TracesPage workflow", () => {
  it("pre-populates the service filter from ?service= and queries matching traces without a trace_id", () => {
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=&service=checkout"]}>
        <TracesPage />
      </MemoryRouter>
    );

    const serviceSelect = screen.getByLabelText("Service") as HTMLSelectElement;
    expect(serviceSelect.value).toBe("checkout");
    expect(
      recordedQueries.some((q) => q.includes('where service = "checkout"'))
    ).toBe(true);
    expect(screen.getByText("Matching Traces for checkout")).toBeTruthy();
    expect(screen.getByText("tr_checkout_12…")).toBeTruthy();
  });

  it("updates the LQL query when filtering by operation, errors-only, min duration, and time range", () => {
    render(
      <MemoryRouter initialEntries={["/traces"]}>
        <TracesPage />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText("Operation or route"), {
      target: { value: "/v1/charge" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Errors Only" }));
    fireEvent.change(screen.getByLabelText("Min Duration"), {
      target: { value: "200ms" },
    });
    fireEvent.change(screen.getByLabelText("Time range"), {
      target: { value: "24h" },
    });

    const traceSearchQueries = recordedQueries.filter(
      (query) => !query.includes("distinct service")
    );
    const latestQuery = traceSearchQueries[traceSearchQueries.length - 1];
    expect(latestQuery).toContain('where timestamp >= ago(24h)');
    expect(latestQuery).toContain('where event contains "/v1/charge" or route contains "/v1/charge"');
    expect(latestQuery).toContain('where level = "error" or level = "fatal" or status_code >= 500');
    expect(latestQuery).toContain("where duration_ms >= 200");
  });

  it("syncs span_id to the URL when clicking a span and opens SpanDetailPanel automatically on reload", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    // Clicking a span updates URL with span_id
    const { unmount } = render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_1"]}>
        <LocationDisplay />
        <TracesPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId("span-row-sp_child"));
    expect(screen.getByTestId("current-url").textContent).toContain("trace_id=tr_1");
    expect(screen.getByTestId("current-url").textContent).toContain("span_id=sp_child");

    unmount();

    // Reloading with ?trace_id=tr_1&span_id=sp_child auto-opens SpanDetailPanel
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_1&span_id=sp_child"]}>
        <LocationDisplay />
        <TracesPage />
      </MemoryRouter>
    );

    const copyLinkBtn = screen.getByRole("button", { name: /Copy Link/i });
    expect(copyLinkBtn).toBeTruthy();

    fireEvent.click(copyLinkBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copiedUrl = writeText.mock.calls[0][0] as string;
    expect(copiedUrl).toContain("trace_id=tr_1");
    expect(copiedUrl).toContain("span_id=sp_child");
    expect(toastSuccess).toHaveBeenCalledWith("Span link copied to clipboard");
  });

  it("shows a Retry button on trace fetch error that invokes traceQuery.refetch()", () => {
    traceErrorMode = true;
    render(
      <MemoryRouter initialEntries={["/traces?trace_id=tr_fail"]}>
        <TracesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("Failed to fetch trace events")).toBeTruthy();
    expect(screen.getByText("collector timeout")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockTraceRefetch).toHaveBeenCalledTimes(1);
  });

  it("shows a Retry button on trace search error that invokes traceSearchQuery.refetch()", () => {
    searchErrorMode = true;
    render(
      <MemoryRouter initialEntries={["/traces?service=checkout"]}>
        <TracesPage />
      </MemoryRouter>
    );

    expect(screen.getByText("Failed to search traces")).toBeTruthy();
    expect(screen.getByText("search failed")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockSearchRefetch).toHaveBeenCalledTimes(1);
  });
});
