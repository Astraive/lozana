// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ServicesPage from "@/pages/services";

const { useDistinctServicesMock, useServiceGraphMock } = vi.hoisted(() => ({
  useDistinctServicesMock: vi.fn(),
  useServiceGraphMock: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({
  useDistinctServices: useDistinctServicesMock,
  useServiceGraph: useServiceGraphMock,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  useDistinctServicesMock.mockReturnValue({
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
});

describe("ServicesPage error reporting", () => {
  it("displays the actual error message from graphQuery.error and keeps the Retry button", () => {
    const refetchMock = vi.fn();
    useServiceGraphMock.mockImplementation((service: string) => ({
      data: undefined,
      isLoading: false,
      error: service ? new Error("Cortex 502: connection refused") : null,
      refetch: refetchMock,
    }));

    render(
      <MemoryRouter>
        <ServicesPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Topology root service"), {
      target: { value: "checkout" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load topology" }));

    expect(screen.getByRole("alert").textContent).toContain("Cortex 502: connection refused");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchMock).toHaveBeenCalledTimes(1);
  });
});
