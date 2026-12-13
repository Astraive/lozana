// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorsPage from "@/pages/errors";

const { useInfiniteErrorEventsMock, useErrorSummaryMock } = vi.hoisted(() => ({
  useInfiniteErrorEventsMock: vi.fn(),
  useErrorSummaryMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useInfiniteErrorEvents: useInfiniteErrorEventsMock,
  useErrorKpiSummary: useErrorSummaryMock,
}));

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ErrorsPage honest KPI states", () => {
  it("renders skeleton placeholders instead of 0 while loading", () => {
    useInfiniteErrorEventsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });
    useErrorSummaryMock.mockReturnValue({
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

  it("renders -- in all three KPI cards on query error", () => {
    useInfiniteErrorEventsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Collector unreachable"),
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    });
    useErrorSummaryMock.mockReturnValue({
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
});
