// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import ErrorsPage from "@/pages/errors";

const {
  navigateMock,
  useInfiniteErrorEventsMock,
  useErrorKpiSummaryMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  useInfiniteErrorEventsMock: vi.fn(),
  useErrorKpiSummaryMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/lib/hooks", () => ({
  useInfiniteErrorEvents: useInfiniteErrorEventsMock,
  useErrorKpiSummary: useErrorKpiSummaryMock,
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
  useErrorKpiSummaryMock.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  });
});

describe("ErrorsPage triage hardening", () => {
  it("renders skeleton and dash placeholders in all three KPI cards while loading and on error", () => {
    useInfiniteErrorEventsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });
    useErrorKpiSummaryMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });

    const { rerender } = render(<ErrorsPage />);
    expect(screen.getByLabelText("Loading total error events")).toBeTruthy();
    expect(screen.getByLabelText("Loading distinct error signatures")).toBeTruthy();
    expect(screen.getByLabelText("Loading failing services")).toBeTruthy();
    expect(screen.getByText("Error Groups (\u2014)")).toBeTruthy();

    useInfiniteErrorEventsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("collector unavailable"),
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });
    useErrorKpiSummaryMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("collector unavailable"),
    });

    rerender(<ErrorsPage />);
    expect(screen.getAllByText("--")).toHaveLength(3);
    expect(screen.getByText("Error Groups (\u2014)")).toBeTruthy();
    expect(screen.getByText("collector unavailable")).toBeTruthy();
  });

  it("shows distinct empty copy when search is empty vs non-empty", () => {
    useInfiniteErrorEventsMock.mockReturnValue({
      data: {
        pages: [{ columns: [], rows: [], has_more: false, truncated: false, next_cursor: "" }],
      },
      isLoading: false,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });

    render(<ErrorsPage />);
    expect(screen.getByText("No error events recorded in the active scope.")).toBeTruthy();
    expect(screen.queryByText("No error groups matching search query.")).toBeNull();

    fireEvent.change(screen.getByPlaceholderText("Search error signatures..."), {
      target: { value: "timeout" },
    });
    expect(screen.getByText("No error groups matching search query.")).toBeTruthy();
  });

  it("only enables Cortex RCA for real incident_id and offers Trace or Explore fallback otherwise", () => {
    useInfiniteErrorEventsMock.mockReturnValue({
      data: {
        pages: [
          {
            columns: [],
            rows: [
              {
                service: "payments",
                error_type: "PaymentError",
                error_code: "ERR_PAY",
                error_message: "card declined",
                timestamp: "2026-12-11T10:00:00.000Z",
                incident_id: "inc-real-123",
              },
              {
                service: "checkout",
                error_type: "TimeoutError",
                error_code: "ERR_TIMEOUT",
                error_message: "upstream timeout",
                timestamp: "2026-12-11T10:01:00.000Z",
                trace_id: "tr-only-456",
              },
              {
                service: "inventory",
                error_type: "StockError",
                error_code: "ERR_STOCK",
                error_message: "out of stock",
                timestamp: "2026-12-11T10:02:00.000Z",
              },
            ],
            has_more: false,
            truncated: false,
            next_cursor: "",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });

    render(<ErrorsPage />);

    const rcaButtons = screen.getAllByRole("button", { name: "Cortex RCA" });
    expect(rcaButtons).toHaveLength(3);

    // Real incident_id -> enabled and navigates to /incidents?incident_id=inc-real-123
    expect((rcaButtons[0] as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(rcaButtons[0]);
    expect(navigateMock).toHaveBeenCalledWith("/incidents?incident_id=inc-real-123");

    // No incident_id (only trace_id) -> Cortex RCA disabled, View Trace navigates to /traces
    expect((rcaButtons[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "View Trace" }));
    expect(navigateMock).toHaveBeenCalledWith("/traces?trace_id=tr-only-456");

    // No incident_id and no trace_id -> Cortex RCA disabled, Open in Explore navigates to /explore
    expect((rcaButtons[2] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Open in Explore" }));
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

    useInfiniteErrorEventsMock.mockReturnValue({
      data: {
        pages: [
          {
            columns: [],
            rows: [
              {
                service: "checkout",
                error_type: "CrashError",
                error_code: "ERR_500",
                error_message: "boom",
                error_stack: "Error: boom\n  at checkout.ts:12",
                timestamp: "2026-12-11T10:00:00.000Z",
              },
            ],
            has_more: false,
            truncated: false,
            next_cursor: "",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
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
