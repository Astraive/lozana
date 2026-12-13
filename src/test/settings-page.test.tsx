// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: toastMocks,
}));

vi.mock("@/components/layout/theme-provider", () => ({
  useTheme: () => ({
    theme: "dark",
    setTheme: vi.fn(),
  }),
}));

import SettingsPage from "@/pages/settings";
import { useAppStore } from "@/stores/app.store";

function setAllowedOrigins(value?: string): void {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  if (!env) return;
  if (value === undefined) delete env.VITE_LOZANA_ALLOWED_ORIGINS;
  else env.VITE_LOZANA_ALLOWED_ORIGINS = value;
}

function resetStore() {
  localStorage.clear();
  sessionStorage.clear();
  useAppStore.setState({
    collectorUrl: "http://localhost:9308",
    cortexUrl: "http://localhost:9312",
    wsUrl: "ws://localhost:9308/ws/tail",
    apiKey: "",
    cortexApiKey: "",
    activeCollector: "",
    activeEnvironment: "all",
    activeDatabaseConnection: "",
    autoRefreshInterval: 0,
    queryScopeRevision: 0,
    connectionStateRevision: 0,
  });
}

function renderSettingsPage() {
  return render(
    <MemoryRouter initialEntries={["/settings"]}>
      <SettingsPage />
    </MemoryRouter>
  );
}

describe("SettingsPage", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    vi.restoreAllMocks();
    toastMocks.success.mockReset();
    toastMocks.error.mockReset();
    toastMocks.info.mockReset();
    setAllowedOrigins(undefined);
    resetStore();
  });

  afterEach(() => {
    cleanup();
    setAllowedOrigins(undefined);
    resetStore();
  });

  it("tests collector connection with draft credentials, tenancy, and explicit empty key", async () => {
    useAppStore.setState({
      apiKey: "saved_key",
      activeCollector: "saved-tenant",
      activeEnvironment: "staging",
    });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/database/connections")) {
        return { ok: true, status: 200, json: async () => ({ connections: [] }) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ status: "ok" }) } as Response;
    });

    renderSettingsPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const collectorInput = screen.getByPlaceholderText("http://localhost:9308");
    const tenancyInput = screen.getByPlaceholderText("default (leave blank for unscoped root)");
    const apiKeyInput = screen.getByPlaceholderText("lz_secret_••••••••••••");

    fireEvent.change(collectorInput, { target: { value: "http://localhost:9399" } });
    fireEvent.change(tenancyInput, { target: { value: "edge-1" } });
    fireEvent.change(apiKeyInput, { target: { value: "draft_key" } });
    fireEvent.click(screen.getByRole("button", { name: "production" }));

    fireEvent.click(screen.getByRole("button", { name: "Test Collector Ping" }));

    await waitFor(() => {
      const statusCall = fetchMock.mock.calls.find(([url]) =>
        String(url).includes("/collectors/edge-1/status")
      );
      expect(statusCall).toBeDefined();
      const headers = new Headers(statusCall?.[1]?.headers);
      expect(headers.get("Authorization")).toBe("Bearer draft_key");
      expect(headers.get("X-Loza-Collector")).toBe("edge-1");
      expect(headers.get("X-Loza-Env")).toBe("production");
    });

    // Clearing the draft API key must probe unauthenticated instead of using store.apiKey
    fireEvent.change(apiKeyInput, { target: { value: "" } });
    fireEvent.change(tenancyInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Test Collector Ping" }));

    await waitFor(() => {
      const unscopedCall = fetchMock.mock.calls.find(
        ([url]) => String(url) === "http://localhost:9399/status"
      );
      expect(unscopedCall).toBeDefined();
      const headers = new Headers(unscopedCall?.[1]?.headers);
      expect(headers.has("Authorization")).toBe(false);
    });
  });

  it.each([401, 403])("shows Unauthorized badge and error toast on HTTP %s", async (status) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/database/connections")) {
        return { ok: true, status: 200, json: async () => ({ connections: [] }) } as Response;
      }
      return { ok: false, status } as Response;
    });

    renderSettingsPage();
    fireEvent.click(screen.getByRole("button", { name: "Test Collector Ping" }));

    expect(await screen.findByText("Unauthorized")).toBeTruthy();
    expect(toastMocks.error).toHaveBeenCalledWith(
      expect.stringContaining(`HTTP ${status}`)
    );
  });

  it("validates all URLs atomically before mutating store or localStorage", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ connections: [] }),
    } as Response);

    renderSettingsPage();
    await screen.findByText("No configured database connections.");

    const collectorInput = screen.getByPlaceholderText("http://localhost:9308");
    const wsInput = screen.getByPlaceholderText("ws://localhost:9308/ws/tail");
    const apiKeyInput = screen.getByPlaceholderText("lz_secret_••••••••••••");

    fireEvent.change(collectorInput, { target: { value: "http://localhost:9309" } });
    fireEvent.change(wsInput, { target: { value: "ws://untrusted.example.com/ws/tail" } });
    fireEvent.change(apiKeyInput, { target: { value: "lz_new_key" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(toastMocks.error).toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
    expect(useAppStore.getState().collectorUrl).toBe("http://localhost:9308");
    expect(useAppStore.getState().wsUrl).toBe("ws://localhost:9308/ws/tail");
    expect(useAppStore.getState().apiKey).toBe("");
    expect(localStorage.getItem("loza-collector-url")).toBeNull();
    expect(localStorage.getItem("loza-ws-url")).toBeNull();
    expect(sessionStorage.getItem("loza-api-key")).toBeNull();
  });

  it("rejects plaintext remote URL when saving with a draft API key", async () => {
    setAllowedOrigins("http://allowed.example.com");
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ connections: [] }),
    } as Response);

    renderSettingsPage();
    await screen.findByText("No configured database connections.");

    const collectorInput = screen.getByPlaceholderText("http://localhost:9308");
    const apiKeyInput = screen.getByPlaceholderText("lz_secret_••••••••••••");

    fireEvent.change(collectorInput, { target: { value: "http://allowed.example.com" } });
    fireEvent.change(apiKeyInput, { target: { value: "lz_secret" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(toastMocks.error).toHaveBeenCalledWith(expect.stringMatching(/https:\/\/ or wss:\/\//));
    expect(toastMocks.success).not.toHaveBeenCalled();
    expect(useAppStore.getState().apiKey).toBe("");
    expect(useAppStore.getState().collectorUrl).toBe("http://localhost:9308");
  });

  it("surfaces database load errors (including HTML parse errors) and recovers on Retry", async () => {
    let fail = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (fail) {
        return {
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError("Unexpected token '<', \"<!doctype \"... is not valid JSON");
          },
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          connections: [
            {
              name: "analytics",
              backend: "duckdb",
              capabilities: [],
              enabled: true,
              primary: true,
              health: "healthy",
            },
          ],
        }),
      } as Response;
    });

    renderSettingsPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load database connections");
    expect(alert.textContent).toContain("Unexpected token");
    expect(screen.queryByText("No configured database connections.")).toBeNull();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("analytics")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reloads database connections when store.apiKey changes", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("Authorization") !== "Bearer lz_valid_key") {
        return {
          ok: false,
          status: 401,
          text: async () => JSON.stringify({ error: "unauthorized" }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          connections: [
            {
              name: "prod-clickhouse",
              backend: "clickhouse",
              capabilities: [],
              enabled: true,
              primary: true,
              health: "healthy",
            },
          ],
        }),
      } as Response;
    });

    renderSettingsPage();

    expect(await screen.findByRole("alert")).toBeTruthy();

    const apiKeyInput = screen.getByPlaceholderText("lz_secret_••••••••••••");
    fireEvent.change(apiKeyInput, { target: { value: "lz_valid_key" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("prod-clickhouse")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("persists autoRefreshInterval reset to 0 in store and localStorage", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ connections: [] }),
    } as Response);

    useAppStore.getState().setAutoRefreshInterval(30);
    expect(useAppStore.getState().autoRefreshInterval).toBe(30);

    renderSettingsPage();
    await screen.findByText("No configured database connections.");
    fireEvent.click(screen.getByRole("button", { name: "Reset Defaults" }));

    expect(useAppStore.getState().autoRefreshInterval).toBe(0);
    const persisted = JSON.parse(localStorage.getItem("loza-app-store") || "{}") as {
      state?: { autoRefreshInterval?: number };
    };
    expect(persisted.state?.autoRefreshInterval).toBe(0);
  });
});
