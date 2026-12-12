import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLoopbackHost,
  isRootRelativePath,
  validateEndpointUrl,
  EndpointValidationError,
} from "@/lib/api/endpoint-policy";
import {
  fetchCortexJSON,
  fetchJSON,
  getCollectorUrl,
  getCortexUrl,
  getWebSocketUrl,
  isCredentialSafeTarget,
  testCollectorConnection,
  validateBaseUrl,
} from "@/lib/api/client";
import { buildTailWebSocketUrl } from "@/lib/api/streaming";
import { migratePersistedAppState, useAppStore } from "@/stores/app.store";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
  };
}

function setAllowedOrigins(value?: string): void {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  if (!env) return;
  if (value === undefined) delete env.VITE_LOZANA_ALLOWED_ORIGINS;
  else env.VITE_LOZANA_ALLOWED_ORIGINS = value;
}

const DEFAULTS = {
  collectorUrl: "http://localhost:9308",
  cortexUrl: "http://localhost:9312",
  wsUrl: "ws://localhost:9308/ws/tail",
  apiKey: "",
  activeCollector: "",
  activeEnvironment: "all" as const,
};

describe("Endpoint URL policy", () => {
  beforeEach(() => {
    useAppStore.setState({ ...DEFAULTS });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    useAppStore.setState({ ...DEFAULTS });
    setAllowedOrigins(undefined);
    vi.unstubAllGlobals();
  });

  it("recognizes loopback hosts", () => {
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("127.42.1.9")).toBe(true);
    expect(isLoopbackHost("[::1]")).toBe(true);
    expect(isLoopbackHost("collector.example.com")).toBe(false);
  });

  it("accepts plaintext URLs for loopback hosts only", () => {
    expect(validateEndpointUrl("http://localhost:9308", { purpose: "http" }).host).toBe(
      "localhost:9308"
    );
    expect(
      validateEndpointUrl("ws://127.0.0.1:9308/ws/tail", { purpose: "websocket" }).protocol
    ).toBe("ws:");

    expect(() =>
      validateEndpointUrl("http://collector.example.com", {
        purpose: "http",
        requireTls: true,
      })
    ).toThrow(EndpointValidationError);
    expect(() =>
      validateEndpointUrl("ws://collector.example.com/ws/tail", {
        purpose: "websocket",
        requireTls: true,
      })
    ).toThrow(/https:\/\/ or wss:\/\//);
  });

  it("rejects disallowed and malformed origins regardless of scheme", () => {
    expect(() =>
      validateEndpointUrl("https://attacker.example.com", { purpose: "http" })
    ).toThrow(/not in the allowed origin list/);
    expect(() => validateEndpointUrl("javascript:alert(1)", { purpose: "http" })).toThrow();
    expect(() =>
      validateEndpointUrl("https://user:pass@api.example.com", { purpose: "http" })
    ).toThrow(/must not contain credentials/);
  });

  it("accepts explicitly allowlisted secure origins", () => {
    setAllowedOrigins("https://api.example.com, https://cortex.example.com:9312");
    expect(() =>
      validateEndpointUrl("wss://api.example.com/ws/tail", {
        purpose: "websocket",
        requireTls: true,
      })
    ).not.toThrow();
    expect(() =>
      validateEndpointUrl("https://cortex.example.com:9312/healthz", {
        purpose: "http",
        requireTls: true,
      })
    ).not.toThrow();
  });

  it("rejects unsafe URLs in the settings store without persisting them", () => {
    const storage = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);
    useAppStore.setState({ apiKey: "lz_key" });

    expect(() => useAppStore.getState().setCollectorUrl("http://api.example.com")).toThrow(
      /https:\/\/ or wss:\/\//
    );
    expect(() => useAppStore.getState().setWsUrl("ws://api.example.com/ws/tail")).toThrow();
    expect(useAppStore.getState().collectorUrl).toBe(DEFAULTS.collectorUrl);
    expect(useAppStore.getState().wsUrl).toBe(DEFAULTS.wsUrl);
    expect(storage.getItem("loza-collector-url")).toBeNull();
    expect(storage.getItem("loza-ws-url")).toBeNull();

    // Unchanged wsUrl should return early without writing to storage
    useAppStore.getState().setWsUrl(DEFAULTS.wsUrl);
    expect(storage.getItem("loza-ws-url")).toBeNull();

    expect(() => useAppStore.getState().setCollectorUrl("http://localhost:9309/")).not.toThrow();
    expect(useAppStore.getState().collectorUrl).toBe("http://localhost:9309");
  });

  it("drops tampered URLs from persisted state on migration", () => {
    const migrated = migratePersistedAppState({
      collectorUrl: "http://attacker.example.com",
      cortexUrl: "https://attacker.example.com",
      wsUrl: "ws://attacker.example.com/ws/tail",
      theme: "light",
    });

    expect(migrated.collectorUrl).toBe(DEFAULTS.collectorUrl);
    expect(migrated.cortexUrl).toBe(DEFAULTS.cortexUrl);
    expect(migrated.wsUrl).toBe(DEFAULTS.wsUrl);
    expect(JSON.stringify(migrated)).not.toContain("attacker.example.com");
  });

  it("resolves root-relative same-origin paths against window.location.origin and upgrades WebSockets", () => {
    vi.stubGlobal("window", {
      location: { origin: "https://lozana.example.com" },
    });
    try {
      expect(isRootRelativePath("/api/collector")).toBe(true);
      expect(isRootRelativePath("//evil.example/api")).toBe(false);
      expect(isRootRelativePath("/\\evil.example/api")).toBe(false);

      const collector = validateEndpointUrl("/api/collector", {
        purpose: "http",
        requireTls: true,
      });
      expect(collector.toString()).toBe("https://lozana.example.com/api/collector");

      const cortex = validateEndpointUrl("/api/cortex", {
        purpose: "http",
        requireTls: true,
      });
      expect(cortex.toString()).toBe("https://lozana.example.com/api/cortex");

      const ws = validateEndpointUrl("/api/collector/ws/tail", {
        purpose: "websocket",
        requireTls: true,
      });
      expect(ws.toString()).toBe("wss://lozana.example.com/api/collector/ws/tail");

      expect(
        buildTailWebSocketUrl("/api/collector/ws/tail", "edge-1", "production", {
          service: "api",
        })
      ).toBe(
        "wss://lozana.example.com/api/collector/collectors/edge-1/ws/tail?service=api&environment=production"
      );

      expect(validateBaseUrl("/api/collector").toString()).toBe(
        "https://lozana.example.com/api/collector"
      );
      expect(isCredentialSafeTarget("/api/collector")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("upgrades root-relative WebSocket paths to ws:// on localhost and enforces TLS on plaintext remote origins", () => {
    vi.stubGlobal("window", {
      location: { origin: "http://localhost:8080" },
    });
    try {
      expect(
        validateEndpointUrl("/api/collector/ws/tail", {
          purpose: "websocket",
          requireTls: true,
        }).toString()
      ).toBe("ws://localhost:8080/api/collector/ws/tail");
      expect(isCredentialSafeTarget("/api/collector")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }

    vi.stubGlobal("window", {
      location: { origin: "http://lozana.example.com" },
    });
    try {
      expect(
        validateEndpointUrl("/api/collector", { purpose: "http", requireTls: false }).toString()
      ).toBe("http://lozana.example.com/api/collector");
      expect(() =>
        validateEndpointUrl("/api/collector", { purpose: "http", requireTls: true })
      ).toThrow(/https:\/\/ or wss:\/\//);
      expect(() =>
        validateEndpointUrl("/api/collector/ws/tail", {
          purpose: "websocket",
          requireTls: true,
        })
      ).toThrow(/https:\/\/ or wss:\/\//);
      expect(isCredentialSafeTarget("/api/collector")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects protocol-relative URLs in endpoint validation", () => {
    vi.stubGlobal("window", {
      location: { origin: "https://lozana.example.com" },
    });
    try {
      for (const bad of ["//evil.example", "//evil.example/api", "/\\evil.example/api"]) {
        expect(() => validateEndpointUrl(bad, { purpose: "http" })).toThrow(
          EndpointValidationError
        );
        expect(() => validateEndpointUrl(bad, { purpose: "websocket" })).toThrow(
          EndpointValidationError
        );
        expect(() => validateBaseUrl(bad)).toThrow();
        expect(isCredentialSafeTarget(bad)).toBe(false);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resolves same-origin relative endpoints in client getters and keeps credentials isolated", async () => {
    vi.stubGlobal("window", {
      location: { origin: "https://lozana.example.com" },
    });
    try {
      useAppStore.setState({
        collectorUrl: "/api/collector",
        cortexUrl: "/api/cortex",
        wsUrl: "/api/collector/ws/tail",
        apiKey: "lz_same_origin_key",
      });

      expect(getCollectorUrl()).toBe("https://lozana.example.com/api/collector");
      expect(getCortexUrl()).toBe("https://lozana.example.com/api/cortex");
      expect(getWebSocketUrl()).toBe("wss://lozana.example.com/api/collector/ws/tail");

      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true }),
      } as Response);

      await fetchJSON("/health");
      await fetchCortexJSON("/healthz");

      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
        "https://lozana.example.com/api/collector/health"
      );
      expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
        "Bearer lz_same_origin_key"
      );

      expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
        "https://lozana.example.com/api/cortex/healthz"
      );
      expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).has("Authorization")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Credential transport", () => {
  beforeEach(() => {
    useAppStore.setState({ ...DEFAULTS });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    useAppStore.setState({ ...DEFAULTS });
    setAllowedOrigins(undefined);
  });

  it("discards configured URLs that fail validation", () => {
    useAppStore.setState({
      collectorUrl: "http://attacker.example.com",
      cortexUrl: "http://attacker.example.com",
      wsUrl: "ws://attacker.example.com/ws/tail",
    });

    expect(getCollectorUrl()).toBe(DEFAULTS.collectorUrl);
    expect(getCortexUrl()).toBe(DEFAULTS.cortexUrl);
    expect(getWebSocketUrl()).toBe(DEFAULTS.wsUrl);
  });

  it("sends the bearer header over a validated secure endpoint", async () => {
    setAllowedOrigins("https://api.example.com");
    useAppStore.setState({
      apiKey: "lz_secret",
      collectorUrl: "https://api.example.com",
      cortexUrl: "https://api.example.com",
      wsUrl: "wss://api.example.com/ws/tail",
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    } as Response);

    await fetchJSON("/health");

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer lz_secret");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.example.com/health");
  });

  it("never attaches a bearer credential to a plaintext non-loopback endpoint", async () => {
    useAppStore.setState({
      apiKey: "lz_secret",
      // setState bypasses the validating setter to simulate tampered storage.
      collectorUrl: "http://api.example.com",
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    } as Response);

    await fetchJSON("/health");

    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain("api.example.com");
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer lz_secret");
  });

  it("refuses to send bearer credentials to a plaintext remote target during connection test", async () => {
    setAllowedOrigins("http://api.example.com");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    const result = await testCollectorConnection("http://api.example.com", {
      apiKey: "lz_draft_secret",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(0);
    expect(result.error).toMatch(/https:\/\/ or wss:\/\//);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
