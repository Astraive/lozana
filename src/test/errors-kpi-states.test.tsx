// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorsPage from "@/pages/errors";

const {
  useErrorGroupsMock,
  useErrorTrendsMock,
  useErrorGroupSamplesMock,
  useErrorGroupTriageMock,
  useUpdateErrorGroupTriageMock,
} = vi.hoisted(() => ({
  useErrorGroupsMock: vi.fn(),
  useErrorTrendsMock: vi.fn(),
  useErrorGroupSamplesMock: vi.fn(),
  useErrorGroupTriageMock: vi.fn(),
  useUpdateErrorGroupTriageMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorTrends: useErrorTrendsMock,
  useErrorGroupSamples: useErrorGroupSamplesMock,
  useErrorGroupTriage: useErrorGroupTriageMock,
  useUpdateErrorGroupTriage: useUpdateErrorGroupTriageMock,
}));

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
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

describe("ErrorsPage honest KPI states", () => {
  it("renders skeleton placeholders instead of 0 while loading", () => {
    useErrorGroupsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
    });

    render(
      <MemoryRouter>
        <ErrorsPage />
      </MemoryRouter>
    );

    expect(screen.getByLabelText("Loading total error events")).toBeTruthy();
    expect(screen.getByLabelText("Loading distinct error signatures")).toBeTruthy();
    expect(screen.getByLabelText("Loading failing services")).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("renders -- in all three KPI metrics on query error", () => {
    useErrorGroupsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Collector unreachable"),
    });

    render(
      <MemoryRouter>
        <ErrorsPage />
      </MemoryRouter>
    );

    expect(screen.getAllByText("--")).toHaveLength(3);
    expect(screen.queryByText("0")).toBeNull();
  });

  it("displays true server-aggregated total counts beyond 100 events", () => {
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "DatabaseTimeoutError",
            "error.code": "ERR_504",
            event_count: 642,
            first_seen: "2026-11-20T01:00:00.000Z",
            last_seen: "2026-11-20T09:00:00.000Z",
          },
          {
            service: "auth-service",
            "error.type": "InvalidJWTError",
            "error.code": "ERR_401",
            event_count: 318,
            first_seen: "2026-11-20T02:00:00.000Z",
            last_seen: "2026-11-20T08:30:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });

    render(
      <MemoryRouter>
        <ErrorsPage />
      </MemoryRouter>
    );

    expect(screen.getByText("960")).toBeTruthy();
    expect(screen.getAllByText("2").length).toBeGreaterThanOrEqual(2);
  });
});
