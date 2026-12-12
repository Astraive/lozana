// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequireAuth } from "@/app/app";
import SettingsPage from "@/pages/settings";
import { ThemeProvider } from "@/components/layout/theme-provider";
import {
  AUTH_REDIRECT_STORAGE_KEY,
  buildRedirectTarget,
  clearRedirectTarget,
  readRedirectTarget,
  sanitizeRedirectTarget,
  saveRedirectTarget,
} from "@/lib/auth/redirect";
import { testCollectorConnection, testCortexConnection } from "@/lib/api/client";
import { useAppStore } from "@/stores/app.store";

vi.mock("@/lib/api/events", () => ({
  listDatabaseConnections: vi.fn().mockResolvedValue([]),
  testDatabaseConnection: vi.fn(),
}));

const { toastSuccess, toastError, toastInfo } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
    info: toastInfo,
  },
}));

function LocationProbe({ label }: { label: string }) {
  const location = useLocation();
  return (
    <div data-testid="location-probe">
      {label}:{location.pathname}
      {location.search}
      {location.hash}
    </div>
  );
}

function renderWithRoutes(initialEntries: Array<string | { pathname: string; search?: string; hash?: string; state?: unknown }>) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<LocationProbe label="overview" />} />
            <Route path="/explore" element={<LocationProbe label="explore" />} />
            <Route path="/traces" element={<LocationProbe label="traces" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

const DEFAULT_STORE_STATE = {
  collectorUrl: "http://localhost:9308",
  cortexUrl: "http://localhost:9312",
  wsUrl: "ws://localhost:9308/ws/tail",
  apiKey: "",
  cortexApiKey: "",
  activeCollector: "",
  activeEnvironment: "all" as const,
  activeDatabaseConnection: "",
  autoRefreshInterval: 0,
  queryScopeRevision: 0,
  connectionStateRevision: 0,
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useAppStore.setState({ ...DEFAULT_STORE_STATE });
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
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("Redirect target sanitization", () => {
  it("preserves internal relative paths with query strings and hashes", () => {
    expect(sanitizeRedirectTarget("/explore?q=level%3Aerror&range=1h")).toBe(
      "/explore?q=level%3Aerror&range=1h"
    );
    expect(sanitizeRedirectTarget("/traces?trace_id=abc123#span-42")).toBe(
      "/traces?trace_id=abc123#span-42"
    );
    expect(
      buildRedirectTarget({
        pathname: "/explore",
        search: "?q=level%3Aerror&range=1h",
        hash: "#results",
      })
    ).toBe("/explore?q=level%3Aerror&range=1h#results");
  });

  it("rejects external origins, protocol-relative paths, control chars, and /settings loops", () => {
    expect(sanitizeRedirectTarget("https://evil.example.com/explore")).toBeNull();
    expect(sanitizeRedirectTarget("http://evil.example.com")).toBeNull();
    expect(sanitizeRedirectTarget("//evil.example.com/explore")).toBeNull();
    expect(sanitizeRedirectTarget("/\\evil.example.com/explore")).toBeNull();
    expect(sanitizeRedirectTarget("javascript:alert(1)")).toBeNull();
    expect(sanitizeRedirectTarget("/settings")).toBeNull();
    expect(sanitizeRedirectTarget("/settings?foo=bar")).toBeNull();
    expect(sanitizeRedirectTarget("/settings/profile")).toBeNull();
    expect(sanitizeRedirectTarget("/explore\nheader:injected")).toBeNull();
    expect(sanitizeRedirectTarget("")).toBeNull();
    expect(sanitizeRedirectTarget(null)).toBeNull();
  });

  it("persists, reads, and clears sanitized redirect targets in sessionStorage only", () => {
    expect(saveRedirectTarget("/explore?q=level%3Aerror")).toBe("/explore?q=level%3Aerror");
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBe("/explore?q=level%3Aerror");
    expect(localStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBeNull();
    expect(readRedirectTarget()).toBe("/explore?q=level%3Aerror");

    clearRedirectTarget();
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBeNull();
    expect(readRedirectTarget()).toBeNull();
  });

  it("clears tampered redirect values from sessionStorage on read", () => {
    sessionStorage.setItem(AUTH_REDIRECT_STORAGE_KEY, "//attacker.example.com");
    expect(readRedirectTarget()).toBeNull();
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBeNull();
  });
});

describe("Draft-key connection tests", () => {
  it("sends Authorization Bearer header with draft collector key and tenancy without prior save", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    const result = await testCollectorConnection({
      url: "http://localhost:9308/",
      apiKey: "lz_draft_token_123",
      activeCollector: "edge-west",
      activeEnvironment: "staging",
    });

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "http://localhost:9308/collectors/edge-west/status"
    );
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer lz_draft_token_123");
    expect(headers.get("X-Loza-Collector")).toBe("edge-west");
    expect(headers.get("X-Loza-Env")).toBe("staging");
    expect(localStorage.getItem("loza-api-key")).toBeNull();
    expect(sessionStorage.getItem("loza-api-key")).toBeNull();
  });

  it("rejects testing a draft collector API key against a non-loopback http:// URL with zero network requests", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const result = await testCollectorConnection({
      url: "http://collector.example.com:9308",
      apiKey: "lz_draft_token_123",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(0);
    expect(result.error).toMatch(/https:\/\/ or wss:\/\//);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tests Cortex with a draft cortexApiKey without forwarding the collector key", async () => {
    useAppStore.setState({ apiKey: "lz_collector_only" });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    const draftResult = await testCortexConnection({
      url: "http://localhost:9312",
      apiKey: "cx_draft_token",
    });
    expect(draftResult.ok).toBe(true);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer cx_draft_token"
    );

    const emptyResult = await testCortexConnection({
      url: "http://localhost:9312",
      apiKey: "",
    });
    expect(emptyResult.ok).toBe(true);
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).has("Authorization")).toBe(false);
  });

  it("rejects testing a draft Cortex API key against a non-loopback http:// URL with zero network requests", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const result = await testCortexConnection({
      url: "http://cortex.example.com:9312",
      apiKey: "cx_draft_token",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(0);
    expect(result.error).toMatch(/https:\/\/ or wss:\/\//);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Deep-link auth redirect and SettingsPage onboarding", () => {
  it("redirects unauthenticated deep link to /settings, shows banner with destination, tests draft key, and returns on Save and Continue", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    renderWithRoutes(["/explore?q=level%3Aerror&range=1h"]);

    const banner = await screen.findByRole("region", {
      name: "Collector Connection Onboarding",
    });
    expect(banner.textContent).toContain("Connect your Loza Collector to continue");
    expect(banner.textContent).toContain("/explore?q=level%3Aerror&range=1h");
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBe(
      "/explore?q=level%3Aerror&range=1h"
    );

    const saveButton = screen.getByRole("button", { name: /Save & Continue/i });
    expect(saveButton).toBeTruthy();

    const apiKeyInput = screen.getByLabelText(/API Token \/ Bearer Key/i);
    fireEvent.change(apiKeyInput, { target: { value: "lz_draft_session_key" } });

    fireEvent.click(screen.getByRole("button", { name: /Test Collector Ping/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const testHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(testHeaders.get("Authorization")).toBe("Bearer lz_draft_session_key");
    expect(await screen.findByText(/Draft key verified/i)).toBeTruthy();

    // Draft key is not persisted to localStorage before or after save
    expect(localStorage.getItem("loza-api-key")).toBeNull();

    fireEvent.click(saveButton);

    const probe = await screen.findByTestId("location-probe");
    expect(probe.textContent).toBe("explore:/explore?q=level%3Aerror&range=1h");
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem("loza-api-key")).toBe("lz_draft_session_key");
    expect(localStorage.getItem("loza-api-key")).toBeNull();
  });

  it("preserves pending redirect target across a page refresh on /settings", async () => {
    sessionStorage.setItem(AUTH_REDIRECT_STORAGE_KEY, "/traces?trace_id=abc123#span-9");

    // Simulate reload on /settings with empty router state
    renderWithRoutes(["/settings"]);

    const banner = await screen.findByRole("region", {
      name: "Collector Connection Onboarding",
    });
    expect(banner.textContent).toContain("/traces?trace_id=abc123#span-9");

    const apiKeyInput = screen.getByLabelText(/API Token \/ Bearer Key/i);
    fireEvent.change(apiKeyInput, { target: { value: "lz_reloaded_key" } });
    fireEvent.click(screen.getByRole("button", { name: /Save & Continue/i }));

    const probe = await screen.findByTestId("location-probe");
    expect(probe.textContent).toBe("traces:/traces?trace_id=abc123#span-9");
    expect(sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY)).toBeNull();
  });

  it("hides onboarding banner and stays on /settings when authenticated without redirect state", () => {
    sessionStorage.setItem("loza-api-key", "lz_existing_key");
    useAppStore.setState({ apiKey: "lz_existing_key" });

    renderWithRoutes(["/settings"]);

    expect(
      screen.queryByRole("region", { name: "Collector Connection Onboarding" })
    ).toBeNull();
    const saveButton = screen.getByRole("button", { name: /Save Changes/i });
    expect(saveButton).toBeTruthy();

    fireEvent.click(saveButton);
    expect(toastSuccess).toHaveBeenCalledWith("Settings saved successfully");
    expect(screen.getByText("System Settings")).toBeTruthy();
  });

  it("allows dismissing the onboarding banner", () => {
    renderWithRoutes(["/settings"]);

    expect(
      screen.getByRole("region", { name: "Collector Connection Onboarding" })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss onboarding banner" }));
    expect(
      screen.queryByRole("region", { name: "Collector Connection Onboarding" })
    ).toBeNull();
  });
});
