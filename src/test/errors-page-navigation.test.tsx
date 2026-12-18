// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  mutateTriageMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  useErrorGroupsMock: vi.fn(),
  useErrorSummaryMock: vi.fn(),
  useErrorTrendsMock: vi.fn(),
  useErrorGroupSamplesMock: vi.fn(),
  useErrorGroupTriageMock: vi.fn(),
  mutateTriageMock: vi.fn(),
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
  useUpdateErrorGroupTriage: () => ({
    mutate: mutateTriageMock,
    isPending: false,
  }),
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  useErrorSummaryMock.mockReturnValue({
    data: { rows: [{ event_count: 245 }] },
    isLoading: false,
    isError: false,
  });
  useErrorGroupsMock.mockReturnValue({
    data: {
      rows: [
        {
          service: "checkout-api",
          "error.type": "TypeError",
          "error.code": "ERR_500",
          event_count: 245,
          first_seen: "2026-11-20T08:00:00.000Z",
          last_seen: "2026-11-20T09:00:00.000Z",
        },
      ],
    },
    isLoading: false,
    isError: false,
  });
  useErrorTrendsMock.mockReturnValue({
    data: { rows: [] },
    isLoading: false,
    isError: false,
  });
  useErrorGroupSamplesMock.mockReturnValue({
    data: {
      rows: [
        {
          event_id: "evt_1",
          service: "checkout-api",
          "error.type": "TypeError",
          "error.code": "ERR_500",
          "error.message": "request failed",
          "error.stack": "TypeError: request failed\n  at handler.ts:42",
          trace_id: "tr_8f9a2e41",
          timestamp: "2026-11-20T09:00:00.000Z",
        },
      ],
    },
    isLoading: false,
    isError: false,
  });
  useErrorGroupTriageMock.mockReturnValue({
    data: {},
    isLoading: false,
    isError: false,
  });
});

describe("Errors page triage, Explore, and Trace navigation", () => {
  it("navigates with service, error.type, and error.code filters when Query Events in Explore is clicked", () => {
    render(<ErrorsPage />);

    // Samples should not be fetched until a group row is selected.
    expect(useErrorGroupSamplesMock).toHaveBeenCalledWith(null, expect.anything(), 10);

    fireEvent.click(screen.getByText("TypeError"));
    fireEvent.click(screen.getByRole("button", { name: "Query Events in Explore" }));

    const query =
      'from events | where service = "checkout-api" and (level = "error" or level = "fatal") and error.type = "TypeError" and error.code = "ERR_500" | sort timestamp desc | limit 50';
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith(`/explore?q=${encodeURIComponent(query)}`);
  });

  it("navigates to /traces?trace_id=<id> when View Trace is clicked in the detail drawer", () => {
    render(<ErrorsPage />);

    fireEvent.click(screen.getByText("TypeError"));
    fireEvent.click(screen.getByRole("button", { name: /View Trace/i }));

    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith("/traces?trace_id=tr_8f9a2e41");
  });

  it("persists resolve triage action via collector triage mutation", () => {
    render(<ErrorsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Resolve TypeError" }));

    expect(mutateTriageMock).toHaveBeenCalledWith(
      {
        fingerprint: "checkout-api::TypeError::ERR_500",
        payload: { status: "resolved" },
      },
      expect.any(Object),
    );
  });

  it("surfaces a resolved group with newer last_seen under Unresolved with a Regressed badge", () => {
    useErrorGroupTriageMock.mockReturnValue({
      data: {
        "checkout-api::TypeError::ERR_500": {
          fingerprint: "checkout-api::TypeError::ERR_500",
          status: "resolved",
          resolved_at: "2026-11-20T08:30:00.000Z",
          assignee: "@maya",
        },
      },
      isLoading: false,
      isError: false,
    });

    render(<ErrorsPage />);

    expect(screen.getByText("Unresolved (1)")).toBeTruthy();
    expect(screen.getByText("Resolved (0)")).toBeTruthy();
    expect(screen.getByText("Regressed")).toBeTruthy();
    expect(screen.getByText("@maya")).toBeTruthy();
  });
});
