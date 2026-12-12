// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { RequireAuth } from "@/app/app";
import { extractRedirectFrom, getSafeRedirectTarget } from "@/lib/auth/redirect";
import { useAppStore } from "@/stores/app.store";
import SettingsPage from "@/pages/settings";

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: () => Promise.resolve([]),
  testDatabaseConnection: () => Promise.resolve({ healthy: true, duration_ms: 5 }),
}));

vi.mock("@/components/layout/theme-provider", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

function LocationDisplay() {
  const location = useLocation();
  return (
    <div data-testid="location-display">
      {`${location.pathname}${location.search}${location.hash}`}
    </div>
  );
}

describe("Safe redirect target validation", () => {
  it("accepts internal app routes with query strings and hashes", () => {
    expect(getSafeRedirectTarget("/")).toBe("/");
    expect(getSafeRedirectTarget("/traces")).toBe("/traces");
    expect(getSafeRedirectTarget("/traces?limit=50")).toBe("/traces?limit=50");
    expect(getSafeRedirectTarget("/traces?service=api&limit=50#span-42")).toBe(
      "/traces?service=api&limit=50#span-42"
    );
  });

  it("rejects external origins, protocol-relative URLs, backslashes, and control chars", () => {
    expect(getSafeRedirectTarget("https://evil.com/traces")).toBeNull();
    expect(getSafeRedirectTarget("http://evil.com")).toBeNull();
    expect(getSafeRedirectTarget("//evil.com/traces")).toBeNull();
    expect(getSafeRedirectTarget("/\\evil.com")).toBeNull();
    expect(getSafeRedirectTarget("/traces\\evil")).toBeNull();
    expect(getSafeRedirectTarget("javascript:alert(1)")).toBeNull();
    expect(getSafeRedirectTarget("/traces\r\nSet-Cookie: a=b")).toBeNull();
    expect(getSafeRedirectTarget("")).toBeNull();
    expect(getSafeRedirectTarget(null)).toBeNull();
    expect(getSafeRedirectTarget(123)).toBeNull();
  });

  it("rejects /settings paths to prevent redirect loops", () => {
    expect(getSafeRedirectTarget("/settings")).toBeNull();
    expect(getSafeRedirectTarget("/settings?tab=auth")).toBeNull();
    expect(getSafeRedirectTarget("/settings/security")).toBeNull();
  });

  it("extracts valid from state safely", () => {
    expect(extractRedirectFrom({ from: "/traces?limit=50" })).toBe("/traces?limit=50");
    expect(extractRedirectFrom({ from: "https://evil.com" })).toBeNull();
    expect(extractRedirectFrom(null)).toBeNull();
    expect(extractRedirectFrom({})).toBeNull();
  });
});

describe("SettingsPage redirect guidance and save flow", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    sessionStorage.clear();
    localStorage.clear();
    useAppStore.setState({
      collectorUrl: "http://localhost:9308",
      cortexUrl: "http://localhost:9312",
      wsUrl: "ws://localhost:9308/ws/tail",
      apiKey: "",
      cortexApiKey: "",
      activeCollector: "",
      activeEnvironment: "all",
      autoRefreshInterval: 0,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows redirect banner, focuses API token input, saves to sessionStorage, and returns to origin", async () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/settings", state: { from: "/traces?limit=50" } }]}
      >
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/traces" element={<LocationDisplay />} />
        </Routes>
      </MemoryRouter>
    );

    const banner = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.includes("Connect your Loza Collector to continue"));
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain("/traces?limit=50");
    expect(banner?.textContent).toContain("browser session");

    const apiKeyInput = screen.getByLabelText(/API Token \/ Bearer Key/i);
    expect(document.activeElement).toBe(apiKeyInput);

    const saveButton = screen.getByRole("button", { name: /Save & Continue/i });
    fireEvent.change(apiKeyInput, { target: { value: "lz_test_session_key" } });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(screen.getByTestId("location-display").textContent).toBe("/traces?limit=50");
    });

    expect(sessionStorage.getItem("loza-api-key")).toBe("lz_test_session_key");
    expect(localStorage.getItem("loza-api-key")).toBeNull();
  });

  it("stays on /settings when Save & Continue is clicked with an empty API key", () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/settings", state: { from: "/traces?limit=50" } }]}
      >
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/traces" element={<LocationDisplay />} />
        </Routes>
      </MemoryRouter>
    );

    const saveButton = screen.getByRole("button", { name: /Save & Continue/i });
    fireEvent.click(saveButton);

    expect(screen.queryByTestId("location-display")).toBeNull();
    expect(screen.getByText("System Settings")).toBeTruthy();
  });

  it("hides the banner and stays on /settings when visited directly while authenticated", () => {
    useAppStore.setState({ apiKey: "lz_existing_key" });

    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <SettingsPage />
                <LocationDisplay />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(
      screen
        .queryAllByRole("status")
        .find((el) => el.textContent?.includes("Connect your Loza Collector to continue"))
    ).toBeUndefined();
    const saveButton = screen.getByRole("button", { name: /Save Changes/i });
    fireEvent.click(saveButton);

    expect(screen.getByTestId("location-display").textContent).toBe("/settings");
  });

  it("ignores unsafe external redirect origins in location state", () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/settings", state: { from: "https://evil.example/phish" } }]}
      >
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <SettingsPage />
                <LocationDisplay />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    const banner = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.includes("Connect your Loza Collector to continue"));
    expect(banner).toBeTruthy();
    expect(banner?.textContent).not.toContain("evil.example");
    const saveButton = screen.getByRole("button", { name: /Save Changes/i });

    const apiKeyInput = screen.getByLabelText(/API Token \/ Bearer Key/i);
    fireEvent.change(apiKeyInput, { target: { value: "lz_valid_key" } });
    fireEvent.click(saveButton);

    expect(screen.getByTestId("location-display").textContent).toBe("/settings");
  });

  it("redirects unauthenticated navigation via RequireAuth preserving pathname, search, and hash", async () => {
    render(
      <MemoryRouter initialEntries={["/traces?service=api&limit=50#span-1"]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/traces" element={<LocationDisplay />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    const banner = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.includes("Connect your Loza Collector to continue"));
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain("/traces?service=api&limit=50#span-1");

    const apiKeyInput = screen.getByLabelText(/API Token \/ Bearer Key/i);
    expect(document.activeElement).toBe(apiKeyInput);

    fireEvent.change(apiKeyInput, { target: { value: "lz_roundtrip_key" } });
    fireEvent.click(screen.getByRole("button", { name: /Save & Continue/i }));

    await waitFor(() => {
      expect(screen.getByTestId("location-display").textContent).toBe(
        "/traces?service=api&limit=50#span-1"
      );
    });
  });
});
