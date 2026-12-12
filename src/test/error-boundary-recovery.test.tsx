// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { getPublicErrorMessage } from "@/lib/ui-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function CrashyChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("SECRET_INTERNAL_STACK_DETAIL_12345");
  }
  return <div data-testid="healthy-child">Recovered view</div>;
}

describe("ErrorBoundary themed recovery UI", () => {
  it("renders themed recovery card without leaking internal error details and retries cleanly", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;

    function ToggleableCrash() {
      return <CrashyChild shouldThrow={shouldThrow} />;
    }

    render(
      <ErrorBoundary>
        <ToggleableCrash />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText(getPublicErrorMessage())).toBeTruthy();
    expect(screen.queryByText(/SECRET_INTERNAL_STACK_DETAIL_12345/)).toBeNull();

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByTestId("healthy-child").textContent).toBe("Recovered view");
  });

  it("navigates to Overview and resets boundary when Return to Overview is clicked", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    function RoutedHarness() {
      const { pathname } = useLocation();
      const navigate = useNavigate();
      return (
        <ErrorBoundary resetKey={pathname} onReturnHome={() => navigate("/")}>
          <Routes>
            <Route path="/" element={<div data-testid="overview-page">Overview</div>} />
            <Route path="/broken" element={<CrashyChild shouldThrow={true} />} />
          </Routes>
        </ErrorBoundary>
      );
    }

    render(
      <MemoryRouter initialEntries={["/broken"]}>
        <RoutedHarness />
      </MemoryRouter>
    );

    expect(screen.getByText("Something went wrong")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Return to Overview" }));

    expect(screen.getByTestId("overview-page").textContent).toBe("Overview");
  });
});
