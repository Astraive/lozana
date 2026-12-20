// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import ErrorsPage from "@/pages/errors";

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
});
