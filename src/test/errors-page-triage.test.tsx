// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import ErrorsPage from "@/pages/errors";

const {
  navigateMock,
  useErrorGroupsMock,
  useErrorOccurrencesMock,
  useDistinctServicesMock,
  useDistinctEnvironmentsMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  useErrorGroupsMock: vi.fn(),
  useErrorOccurrencesMock: vi.fn(),
  useDistinctServicesMock: vi.fn(),
  useDistinctEnvironmentsMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorOccurrences: useErrorOccurrencesMock,
  useDistinctServices: useDistinctServicesMock,
  useDistinctEnvironments: useDistinctEnvironmentsMock,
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
  useDistinctServicesMock.mockReturnValue({ data: [], isLoading: false, isError: false });
  useDistinctEnvironmentsMock.mockReturnValue({ data: [], isLoading: false, isError: false });
  useErrorOccurrencesMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
    error: null,
  });
});

describe("ErrorsPage triage hardening", () => {
  it("renders skeleton and dash placeholders in all three KPI cards while loading and on error", () => {
    useErrorGroupsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });

    const { rerender } = render(<ErrorsPage />);
    expect(screen.getByLabelText("Loading total error events")).toBeTruthy();
    expect(screen.getByLabelText("Loading distinct error types")).toBeTruthy();
    expect(screen.getByLabelText("Loading failing services")).toBeTruthy();
    expect(screen.getByText("Error Groups (\u2014)")).toBeTruthy();

    useErrorGroupsMock.mockReturnValue({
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
    useErrorGroupsMock.mockReturnValue({
      data: { rows: [], has_more: false, truncated: false },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);
    expect(screen.getByText("No error events recorded in the active scope.")).toBeTruthy();
    expect(screen.queryByText("No error groups matching search query.")).toBeNull();

    fireEvent.change(screen.getByPlaceholderText("Search error signatures..."), {
      target: { value: "timeout" },
    });
    expect(screen.getByText("No error groups matching search query.")).toBeTruthy();
  });

  it("only enables Cortex RCA for real incident_id or trace_id and offers Trace and Explore pivots in the drawer", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "payments",
            "error.type": "PaymentError",
            "error.code": "ERR_PAY",
            sample_message: "card declined",
            event_count: 12,
            first_seen: "2026-12-11T09:00:00.000Z",
            last_seen: "2026-12-11T10:00:00.000Z",
          },
          {
            service: "checkout",
            "error.type": "TimeoutError",
            "error.code": "ERR_TIMEOUT",
            sample_message: "upstream timeout",
            event_count: 7,
            first_seen: "2026-12-11T09:30:00.000Z",
            last_seen: "2026-12-11T10:01:00.000Z",
          },
          {
            service: "inventory",
            "error.type": "StockError",
            "error.code": "ERR_STOCK",
            sample_message: "out of stock",
            event_count: 3,
            first_seen: "2026-12-11T09:45:00.000Z",
            last_seen: "2026-12-11T10:02:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    useErrorOccurrencesMock.mockImplementation((group: { service?: string } | null) => {
      if (group?.service === "payments") {
        return {
          data: {
            rows: [
              {
                event_id: "evt-pay-1",
                service: "payments",
                "error.type": "PaymentError",
                "error.code": "ERR_PAY",
                "error.message": "card declined",
                timestamp: "2026-12-11T10:00:00.000Z",
                incident_id: "inc-real-123",
              },
            ],
          },
          isLoading: false,
          isError: false,
          error: null,
        };
      }
      if (group?.service === "checkout") {
        return {
          data: {
            rows: [
              {
                event_id: "evt-chk-1",
                service: "checkout",
                "error.type": "TimeoutError",
                "error.code": "ERR_TIMEOUT",
                "error.message": "upstream timeout",
                timestamp: "2026-12-11T10:01:00.000Z",
                trace_id: "tr-only-456",
              },
            ],
          },
          isLoading: false,
          isError: false,
          error: null,
        };
      }
      return {
        data: {
          rows: [
            {
              event_id: "evt-inv-1",
              service: "inventory",
              "error.type": "StockError",
              "error.code": "ERR_STOCK",
              "error.message": "out of stock",
              timestamp: "2026-12-11T10:02:00.000Z",
            },
          ],
        },
        isLoading: false,
        isError: false,
        error: null,
      };
    });

    render(<ErrorsPage />);

    // Real incident_id -> enabled and navigates to /incidents?incident_id=inc-real-123
    fireEvent.click(screen.getByRole("button", { name: /PaymentError/i }));
    const payRcaBtn = screen.getByRole("button", { name: "Cortex RCA" }) as HTMLButtonElement;
    expect(payRcaBtn.disabled).toBe(false);
    fireEvent.click(payRcaBtn);
    expect(navigateMock).toHaveBeenCalledWith("/incidents?incident_id=inc-real-123");

    // trace_id present -> View Trace navigates to /traces
    fireEvent.click(screen.getByRole("button", { name: /TimeoutError/i }));
    fireEvent.click(screen.getByRole("button", { name: "View Trace" }));
    expect(navigateMock).toHaveBeenCalledWith("/traces?trace_id=tr-only-456");

    // No incident_id and no trace_id -> Cortex RCA disabled, Query Events in Explore navigates to /explore
    fireEvent.click(screen.getByRole("button", { name: /StockError/i }));
    const stockRcaBtn = screen.getByRole("button", { name: "Cortex RCA" }) as HTMLButtonElement;
    expect(stockRcaBtn.disabled).toBe(true);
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
            sample_message: "boom",
            event_count: 5,
            first_seen: "2026-12-11T09:50:00.000Z",
            last_seen: "2026-12-11T10:00:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    useErrorOccurrencesMock.mockReturnValue({
      data: {
        rows: [
          {
            event_id: "evt-crash-1",
            service: "checkout",
            "error.type": "CrashError",
            "error.code": "ERR_500",
            "error.message": "boom",
            "error.stack": "Error: boom\n  at checkout.ts:12",
            timestamp: "2026-12-11T10:00:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<ErrorsPage />);
    fireEvent.click(screen.getByRole("button", { name: /CrashError/i }));
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Failed to copy to clipboard");
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();

    writeText.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Copied to clipboard");
    });
  });
});
