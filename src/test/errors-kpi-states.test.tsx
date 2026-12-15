// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorsPage from "@/pages/errors";

const {
  useErrorGroupsMock,
  useErrorOccurrencesMock,
  useDistinctServicesMock,
  useDistinctEnvironmentsMock,
} = vi.hoisted(() => ({
  useErrorGroupsMock: vi.fn(),
  useErrorOccurrencesMock: vi.fn(),
  useDistinctServicesMock: vi.fn(),
  useDistinctEnvironmentsMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorOccurrences: useErrorOccurrencesMock,
  useDistinctServices: useDistinctServicesMock,
  useDistinctEnvironments: useDistinctEnvironmentsMock,
}));

afterEach(cleanup);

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

  it("renders -- in all three KPI cards on query error", () => {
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
});
