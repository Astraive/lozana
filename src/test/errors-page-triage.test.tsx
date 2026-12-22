// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import ErrorsPage from "@/pages/errors";
import { ApiError } from "@/lib/api/errors";

const {
  navigateMock,
  useErrorGroupsMock,
  useErrorSummaryMock,
  useErrorTrendsMock,
  useErrorGroupSamplesMock,
  useErrorGroupTriageMock,
  useUpdateErrorGroupTriageMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  useErrorGroupsMock: vi.fn(),
  useErrorSummaryMock: vi.fn(),
  useErrorTrendsMock: vi.fn(),
  useErrorGroupSamplesMock: vi.fn(),
  useErrorGroupTriageMock: vi.fn(),
  useUpdateErrorGroupTriageMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorSummary: useErrorSummaryMock,
  useErrorTrends: useErrorTrendsMock,
  useErrorGroupSamples: useErrorGroupSamplesMock,
  useErrorGroupTriage: useErrorGroupTriageMock,
  useUpdateErrorGroupTriage: useUpdateErrorGroupTriageMock,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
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
    error: null,
  });
  useErrorTrendsMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
  });
  useErrorGroupSamplesMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
  });
  useErrorGroupTriageMock.mockReturnValue({
    data: {},
    isLoading: false,
    isError: false,
    error: null,
  });
  useUpdateErrorGroupTriageMock.mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
  });
});

describe("ErrorsPage triage hardening", () => {
  it("renders skeleton and dash placeholders in all three KPI metrics while loading and on error", () => {
    useErrorGroupsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });
    useErrorSummaryMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });

    const { rerender } = render(<ErrorsPage />);
    expect(screen.getByLabelText("Loading total error events")).toBeTruthy();
    expect(screen.getByLabelText("Loading distinct error types")).toBeTruthy();
    expect(screen.getByLabelText("Loading failing services")).toBeTruthy();

    useErrorGroupsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("collector unavailable"),
    });
    useErrorSummaryMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("collector unavailable"),
    });

    rerender(<ErrorsPage />);
    expect(screen.getAllByText("--")).toHaveLength(3);
    expect(screen.getByText("collector unavailable")).toBeTruthy();
  });

  it("shows distinct empty copy when search is empty vs non-empty", () => {
    useErrorGroupsMock.mockReturnValue({
      data: { rows: [], has_more: false, truncated: false },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);
    expect(screen.getByText("No error events recorded in the selected time range.")).toBeTruthy();
    expect(screen.queryByText("No error groups matching search query.")).toBeNull();

    fireEvent.change(screen.getByPlaceholderText("Search error signatures..."), {
      target: { value: "timeout" },
    });
    expect(screen.getByText("No error groups matching search query.")).toBeTruthy();
  });

  it("only enables Cortex RCA for real incident_id and offers Trace or Explore fallback otherwise", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "payments",
            "error.type": "PaymentError",
            "error.code": "ERR_PAY",
            event_count: 5,
            first_seen: "2026-12-11T10:00:00.000Z",
            last_seen: "2026-12-11T10:00:00.000Z",
          },
          {
            service: "checkout",
            "error.type": "TimeoutError",
            "error.code": "ERR_TIMEOUT",
            event_count: 3,
            first_seen: "2026-12-11T10:01:00.000Z",
            last_seen: "2026-12-11T10:01:00.000Z",
          },
          {
            service: "inventory",
            "error.type": "StockError",
            "error.code": "ERR_STOCK",
            event_count: 2,
            first_seen: "2026-12-11T10:02:00.000Z",
            last_seen: "2026-12-11T10:02:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    const samplesByService: Record<string, Record<string, unknown>[]> = {
      payments: [
        {
          event_id: "evt-1",
          service: "payments",
          "error.type": "PaymentError",
          "error.code": "ERR_PAY",
          "error.message": "card declined",
          timestamp: "2026-12-11T10:00:00.000Z",
          incident_id: "inc-real-123",
        },
      ],
      checkout: [
        {
          event_id: "evt-2",
          service: "checkout",
          "error.type": "TimeoutError",
          "error.code": "ERR_TIMEOUT",
          "error.message": "upstream timeout",
          timestamp: "2026-12-11T10:01:00.000Z",
          trace_id: "tr-only-456",
        },
      ],
      inventory: [
        {
          event_id: "evt-3",
          service: "inventory",
          "error.type": "StockError",
          "error.code": "ERR_STOCK",
          "error.message": "out of stock",
          timestamp: "2026-12-11T10:02:00.000Z",
        },
      ],
    };

    useErrorGroupSamplesMock.mockImplementation((filter: { service: string } | null) => ({
      data: { rows: filter ? (samplesByService[filter.service] ?? []) : [] },
      isLoading: false,
      isError: false,
      error: null,
    }));

    render(<ErrorsPage />);

    // Real incident_id -> enabled and navigates to /incidents?incident_id=inc-real-123
    fireEvent.click(screen.getByText("PaymentError"));
    const paymentRca = screen.getByRole("button", { name: "Cortex RCA" }) as HTMLButtonElement;
    expect(paymentRca.disabled).toBe(false);
    fireEvent.click(paymentRca);
    expect(navigateMock).toHaveBeenCalledWith("/incidents?incident_id=inc-real-123");

    // No incident_id (only trace_id) -> Cortex RCA disabled, View Trace navigates to /traces
    fireEvent.click(screen.getByText("TimeoutError"));
    const timeoutRca = screen.getByRole("button", { name: "Cortex RCA" }) as HTMLButtonElement;
    expect(timeoutRca.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /View Trace/i }));
    expect(navigateMock).toHaveBeenCalledWith("/traces?trace_id=tr-only-456");

    // No incident_id and no trace_id -> Cortex RCA disabled, Query Events in Explore navigates to /explore
    fireEvent.click(screen.getByText("StockError"));
    const stockRca = screen.getByRole("button", { name: "Cortex RCA" }) as HTMLButtonElement;
    expect(stockRca.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Query Events in Explore" }));
    expect(navigateMock).toHaveBeenLastCalledWith(
      expect.stringContaining("/explore?q="),
    );
  });

  it("awaits clipboard write and emits an error toast when clipboard access rejects", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("permission denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout",
            "error.type": "CrashError",
            "error.code": "ERR_500",
            event_count: 1,
            first_seen: "2026-12-11T10:00:00.000Z",
            last_seen: "2026-12-11T10:00:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    useErrorGroupSamplesMock.mockReturnValue({
      data: {
        rows: [
          {
            event_id: "evt-crash",
            service: "checkout",
            error_type: "CrashError",
            error_code: "ERR_500",
            error_message: "boom",
            error_stack: "Error: boom\n  at checkout.ts:12",
            timestamp: "2026-12-11T10:00:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);
    fireEvent.click(screen.getByText("CrashError"));
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Failed to copy stack trace");
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();

    writeText.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Copied to clipboard");
    });
  });

  it("discloses truncated high-cardinality trends and withholds sparklines and trend-derived regression state", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "UpstreamTimeout",
            "error.code": "ERR_504",
            event_count: 85,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    // High-cardinality truncated trend response with a bucket newer than resolved_at
    useErrorTrendsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "UpstreamTimeout",
            "error.code": "ERR_504",
            bin: "2026-12-11T12:00:00.000Z",
            event_count: 10,
          },
        ],
        has_more: true,
        truncated: true,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorGroupTriageMock.mockReturnValue({
      data: {
        "checkout-api::UpstreamTimeout::ERR_504": {
          fingerprint: "checkout-api::UpstreamTimeout::ERR_504",
          status: "resolved",
          resolved_at: "2026-12-11T11:00:00.000Z",
        },
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);

    // Truncation banner is disclosed
    expect(screen.getByText("Trend data incomplete")).toBeTruthy();
    // Group remains in Resolved tab because truncated trend data must not infer last_seen / regression
    expect(screen.getByText("Resolved (1)")).toBeTruthy();
    expect(screen.getByText("Unresolved (0)")).toBeTruthy();
    expect(screen.queryByText("Regressed")).toBeNull();

    // Switch to Resolved tab and confirm Incomplete label is shown instead of a sparkline
    fireEvent.click(screen.getByRole("tab", { name: "Resolved (1)" }));
    expect(screen.getByLabelText("Trend incomplete")).toBeTruthy();
    expect(screen.queryByLabelText("Error volume trend")).toBeNull();
  });

  it("treats high-cardinality 1000-row trend responses without metadata as truncated and withholds sparklines and regression inference", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "UpstreamTimeout",
            "error.code": "ERR_504",
            event_count: 85,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    const highCardinalityRows = Array.from({ length: 1000 }, (_, idx) => ({
      service: idx === 0 ? "checkout-api" : `svc-${idx}`,
      "error.type": idx === 0 ? "UpstreamTimeout" : "OtherError",
      "error.code": idx === 0 ? "ERR_504" : `ERR_${idx}`,
      bin: "2026-12-11T12:00:00.000Z",
      event_count: 1,
    }));
    useErrorTrendsMock.mockReturnValue({
      data: {
        rows: highCardinalityRows,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorGroupTriageMock.mockReturnValue({
      data: {
        "checkout-api::UpstreamTimeout::ERR_504": {
          fingerprint: "checkout-api::UpstreamTimeout::ERR_504",
          status: "resolved",
          resolved_at: "2026-12-11T11:00:00.000Z",
        },
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);

    expect(screen.getByText("Trend data incomplete")).toBeTruthy();
    expect(screen.getByText("Resolved (1)")).toBeTruthy();
    expect(screen.getByText("Unresolved (0)")).toBeTruthy();
    expect(screen.queryByText("Regressed")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Resolved (1)" }));
    expect(screen.getByLabelText("Trend incomplete")).toBeTruthy();
    expect(screen.queryByLabelText("Error volume trend")).toBeNull();
  });

  it("discloses metadata-free trend responses as unknown completeness and withholds sparklines and regression inference", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "UpstreamTimeout",
            "error.code": "ERR_504",
            event_count: 15,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorTrendsMock.mockReturnValue({
      data: {
        rows: [],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);

    expect(screen.getByText("Trend completeness unknown")).toBeTruthy();
    expect(screen.getByLabelText("Trend incomplete")).toBeTruthy();
    expect(screen.queryByLabelText("Error volume trend")).toBeNull();
  });

  it("discloses failed trend queries and does not render silent zero sparklines", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "TimeoutError",
            "error.code": "ERR_504",
            event_count: 12,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorTrendsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("trend query timed out"),
    });

    render(<ErrorsPage />);

    expect(screen.getByText("Trend data unavailable")).toBeTruthy();
    expect(screen.getByLabelText("Trend unavailable")).toBeTruthy();
    expect(screen.queryByLabelText("Error volume trend")).toBeNull();
  });

  it("handles older collectors without /error-groups/triage gracefully with a non-blocking warning", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "TimeoutError",
            "error.code": "ERR_504",
            event_count: 12,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorGroupTriageMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new ApiError("Not Found", 404, "/error-groups/triage"),
    });

    render(<ErrorsPage />);

    expect(screen.getByText("Shared triage state unavailable")).toBeTruthy();
    expect(
      screen.getByText(
        "Collector does not support shared error triage; showing default unresolved status.",
      ),
    ).toBeTruthy();
    // Error groups still render normally
    expect(screen.getByText("TimeoutError")).toBeTruthy();
  });

  it("keeps same-service/type groups with distinct error codes separate through rendering, sparklines, and sample filters", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "GatewayError",
            "error.code": "ERR_502",
            event_count: 30,
          },
          {
            service: "checkout-api",
            "error.type": "GatewayError",
            "error.code": "ERR_504",
            event_count: 10,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorTrendsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "GatewayError",
            "error.code": "ERR_502",
            bin: "2026-12-11T10:00:00.000Z",
            event_count: 30,
          },
          {
            service: "checkout-api",
            "error.type": "GatewayError",
            "error.code": "ERR_504",
            bin: "2026-12-11T11:00:00.000Z",
            event_count: 10,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);

    expect(screen.getByText("ERR_502")).toBeTruthy();
    expect(screen.getByText("ERR_504")).toBeTruthy();
    expect(screen.getAllByLabelText("Error volume trend")).toHaveLength(2);

    fireEvent.click(screen.getByText("ERR_504"));
    expect(useErrorGroupSamplesMock).toHaveBeenLastCalledWith(
      {
        service: "checkout-api",
        errorType: "GatewayError",
        errorCode: "ERR_504",
      },
      expect.anything(),
      10,
    );
  });

  it("passes null errorType and errorCode to useErrorGroupSamples when selecting a group with missing type and code", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "worker-api",
            "error.type": null,
            "error.code": null,
            event_count: 9,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    useErrorTrendsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "worker-api",
            "error.type": null,
            "error.code": null,
            bin: "2026-12-11T10:00:00.000Z",
            event_count: 9,
          },
        ],
        has_more: false,
        truncated: false,
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);

    expect(screen.getByText("UnhandledException")).toBeTruthy();
    expect(screen.getByLabelText("Error volume trend")).toBeTruthy();

    fireEvent.click(screen.getByText("UnhandledException"));
    expect(useErrorGroupSamplesMock).toHaveBeenLastCalledWith(
      {
        service: "worker-api",
        errorType: null,
        errorCode: null,
      },
      expect.anything(),
      10,
    );
  });
});
