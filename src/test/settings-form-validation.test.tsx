// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/pages/settings";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { useAppStore } from "@/stores/app.store";

const mockTestCollectorConnection = vi.fn();
const mockTestCortexConnection = vi.fn();
const mockListDatabaseConnections = vi.fn();

vi.mock("@/lib/api/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/client")>("@/lib/api/client");
  return {
    ...actual,
    testCollectorConnection: (...args: unknown[]) => mockTestCollectorConnection(...args),
    testCortexConnection: (...args: unknown[]) => mockTestCortexConnection(...args),
  };
});

vi.mock("@/lib/api/events", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/events")>("@/lib/api/events");
  return {
    ...actual,
    listDatabaseConnections: (...args: unknown[]) => mockListDatabaseConnections(...args),
    testDatabaseConnection: vi.fn(),
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

function renderSettings() {
  return render(
    <MemoryRouter initialEntries={["/settings"]}>
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe("SettingsPage form validation and live status announcements", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    useAppStore.getState().resetConnectionDefaults();
    mockTestCollectorConnection.mockReset();
    mockTestCortexConnection.mockReset();
    mockListDatabaseConnections.mockReset();
    mockListDatabaseConnections.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("marks invalid Collector, Cortex, and WebSocket URLs with aria-invalid, aria-describedby, and format suggestions", async () => {
    renderSettings();
    await act(async () => {
      await Promise.resolve();
    });

    const collectorInput = screen.getByLabelText("Collector HTTP URL");
    const cortexInput = screen.getByLabelText("Cortex HTTP URL");
    const wsInput = screen.getByLabelText("WebSocket Stream URL");

    fireEvent.change(collectorInput, { target: { value: "localhost:9308" } });
    fireEvent.change(cortexInput, { target: { value: "ftp://localhost:9312" } });
    fireEvent.change(wsInput, { target: { value: "not-a-ws-url" } });

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    // All three fields should be marked invalid simultaneously
    expect(collectorInput.getAttribute("aria-invalid")).toBe("true");
    expect(cortexInput.getAttribute("aria-invalid")).toBe("true");
    expect(wsInput.getAttribute("aria-invalid")).toBe("true");

    const collectorErrorId = collectorInput.getAttribute("aria-describedby");
    const cortexErrorId = cortexInput.getAttribute("aria-describedby");
    const wsErrorId = wsInput.getAttribute("aria-describedby");
    expect(collectorErrorId).toBeTruthy();
    expect(cortexErrorId).toBeTruthy();
    expect(wsErrorId).toBeTruthy();

    const collectorError = document.getElementById(collectorErrorId!);
    const cortexError = document.getElementById(cortexErrorId!);
    const wsError = document.getElementById(wsErrorId!);

    expect(collectorError?.getAttribute("role")).toBe("alert");
    expect(collectorError?.textContent).toContain("http://localhost:9308");
    expect(cortexError?.getAttribute("role")).toBe("alert");
    expect(cortexError?.textContent).toContain("http://localhost:9312");
    expect(wsError?.getAttribute("role")).toBe("alert");
    expect(wsError?.textContent).toContain("ws://localhost:9308/ws/tail");

    // Editing a field clears its error
    fireEvent.change(collectorInput, { target: { value: "http://localhost:9308" } });
    expect(collectorInput.getAttribute("aria-invalid")).toBeNull();
    expect(cortexInput.getAttribute("aria-invalid")).toBe("true");
  });

  it("announces connection test results and database loading state via LiveStatus", async () => {
    let resolveDb: (val: unknown[]) => void = () => {};
    mockListDatabaseConnections.mockReturnValue(
      new Promise((resolve) => {
        resolveDb = resolve;
      })
    );
    mockTestCollectorConnection.mockResolvedValue({
      ok: false,
      latencyMs: 0,
      status: 0,
      error: "Failed to fetch",
    });

    renderSettings();

    // Database loading text is inside a role="status" aria-busy="true" region
    const loadingText = screen.getByText("Loading connections...");
    const dbStatus = loadingText.closest('[role="status"]');
    expect(dbStatus?.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      resolveDb([]);
    });
    expect(screen.getByText("No configured database connections.").closest('[role="status"]')).not.toBeNull();

    // Trigger Collector Ping test failure -> Offline badge announced via role="alert"
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Test Collector Ping/i }));
    });
    const offlineBadge = screen.getByText("Offline");
    expect(offlineBadge.closest('[role="alert"]')).not.toBeNull();
  });
});
