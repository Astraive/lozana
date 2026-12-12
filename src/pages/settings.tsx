import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import { LiveStatus } from "@/components/ui/live-status";
import { useTheme } from "@/components/layout/theme-provider";
import { useAppStore } from "@/stores/app.store";
import { testCollectorConnection, testCortexConnection } from "@/lib/api/client";
import { validateEndpointUrl, type EndpointPurpose } from "@/lib/api/endpoint-policy";
import {
  listDatabaseConnections,
  testDatabaseConnection,
} from "@/lib/api/events";
import type { DatabaseConnectionSummary } from "@/types/api";
import {
  Key,
  Server,
  Moon,
  Sun,
  Monitor,
  Save,
  Palette,
  BrainCircuit,
  Activity,
  Layers,
  RotateCcw,
  RefreshCw,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { APP_VERSION } from "@/lib/version";

interface ConnectionTestState {
  testing: boolean;
  tested: boolean;
  ok: boolean;
  latencyMs: number;
  status: number;
  error?: string;
}

interface EndpointFieldErrors {
  collectorUrl?: string;
  cortexUrl?: string;
  wsUrl?: string;
}

function validateSettingsEndpoint(
  rawUrl: string,
  purpose: EndpointPurpose,
  example: string,
  requireTls: boolean
): string | undefined {
  const cleanUrl = purpose === "http" ? rawUrl.trim().replace(/\/+$/, "") : rawUrl.trim();
  const schemeHint = purpose === "websocket" ? "ws:// or wss://" : "http:// or https://";
  const formatSuggestion = `Enter a valid ${schemeHint} URL (for example, ${example}).`;

  if (!cleanUrl) {
    return formatSuggestion;
  }

  try {
    validateEndpointUrl(cleanUrl, { purpose, requireTls });
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      message.includes("not a valid URL") ||
      message.includes("must use ") ||
      message.includes("is required")
    ) {
      return formatSuggestion;
    }
    return message ? `${message}. ${formatSuggestion}` : formatSuggestion;
  }
}

function useSynchronizedDraft<T>(storeValue: T) {
  const [previousStoreValue, setPreviousStoreValue] = useState(storeValue);
  const [draft, setDraft] = useState(storeValue);

  if (!Object.is(previousStoreValue, storeValue)) {
    setPreviousStoreValue(storeValue);
    setDraft(storeValue);
  }

  return [draft, setDraft] as const;
}

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const store = useAppStore();

  const [collectorUrl, setCollectorUrl] = useSynchronizedDraft(store.collectorUrl);
  const [cortexUrl, setCortexUrl] = useSynchronizedDraft(store.cortexUrl);
  const [wsUrl, setWsUrl] = useSynchronizedDraft(store.wsUrl);
  const [apiKey, setApiKey] = useSynchronizedDraft(store.apiKey);
  const [cortexApiKey, setCortexApiKey] = useSynchronizedDraft(store.cortexApiKey);
  const [activeCollector, setActiveCollector] = useSynchronizedDraft(store.activeCollector);
  const [activeEnvironment, setActiveEnvironment] = useSynchronizedDraft(store.activeEnvironment);
  const [autoRefreshInterval, setAutoRefreshInterval] = useSynchronizedDraft(store.autoRefreshInterval);
  const [endpointErrors, setEndpointErrors] = useState<EndpointFieldErrors>({});

  const [collectorTest, setCollectorTest] = useState<ConnectionTestState>({
    testing: false,
    tested: false,
    ok: false,
    latencyMs: 0,
    status: 0,
  });

  const [databaseConnections, setDatabaseConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [databaseLoading, setDatabaseLoading] = useState(false);
  const [databaseTest, setDatabaseTest] = useState<Record<string, ConnectionTestState>>({});
  useEffect(() => {
    let cancelled = false;
    setDatabaseLoading(true);
    listDatabaseConnections()
      .then((connections) => {
        if (!cancelled) setDatabaseConnections(connections);
      })
      .catch(() => {
        if (!cancelled) setDatabaseConnections([]);
      })
      .finally(() => {
        if (!cancelled) setDatabaseLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store.collectorUrl, store.activeCollector, store.activeEnvironment]);

  const [cortexTest, setCortexTest] = useState<ConnectionTestState>({
    testing: false,
    tested: false,
    ok: false,
    latencyMs: 0,
    status: 0,
  });


  const handleTestCollector = async () => {
    setCollectorTest((s) => ({ ...s, testing: true, tested: false }));
    const result = await testCollectorConnection(collectorUrl);
    setCollectorTest({
      testing: false,
      tested: true,
      ok: result.ok,
      latencyMs: result.latencyMs,
      status: result.status,
      error: result.error,
    });
    if (result.ok) {
      toast.success(`Collector online (${result.latencyMs}ms)`);
    } else {
      toast.error(`Collector connection failed: ${result.error || "Offline"}`);
    }
  };

  const handleTestCortex = async () => {
    setCortexTest((s) => ({ ...s, testing: true, tested: false }));
    const result = await testCortexConnection(cortexUrl);
    setCortexTest({
      testing: false,
      tested: true,
      ok: result.ok,
      latencyMs: result.latencyMs,
      status: result.status,
      error: result.error,
    });
    if (result.ok) {
      toast.success(`Cortex online (${result.latencyMs}ms)`);
    } else {
      toast.error(`Cortex connection failed: ${result.error || "Offline"}`);
    }
  };

  const handleTestDatabase = async (name: string) => {
    setDatabaseTest((state) => ({
      ...state,
      [name]: { testing: true, tested: false, ok: false, latencyMs: 0, status: 0 },
    }));
    const started = performance.now();
    try {
      const result = await testDatabaseConnection(name);
      setDatabaseTest((state) => ({
        ...state,
        [name]: {
          testing: false,
          tested: true,
          ok: result.healthy,
          latencyMs: result.duration_ms,
          status: result.healthy ? 200 : 503,
          error: result.error,
        },
      }));
    } catch (error) {
      setDatabaseTest((state) => ({
        ...state,
        [name]: {
          testing: false,
          tested: true,
          ok: false,
          latencyMs: Math.round(performance.now() - started),
          status: 0,
          error: error instanceof Error ? error.message : "Connection test failed",
        },
      }));
    }
  };

  const handleSave = () => {
    const requireTls = Boolean(store.apiKey);
    const nextErrors: EndpointFieldErrors = {
      collectorUrl: validateSettingsEndpoint(
        collectorUrl,
        "http",
        "http://localhost:9308",
        requireTls
      ),
      cortexUrl: validateSettingsEndpoint(
        cortexUrl,
        "http",
        "http://localhost:9312",
        requireTls
      ),
      wsUrl: validateSettingsEndpoint(
        wsUrl,
        "websocket",
        "ws://localhost:9308/ws/tail",
        requireTls
      ),
    };

    if (nextErrors.collectorUrl || nextErrors.cortexUrl || nextErrors.wsUrl) {
      setEndpointErrors(nextErrors);
      toast.error("Please fix the invalid endpoint URLs before saving");
      return;
    }

    setEndpointErrors({});
    try {
      store.setCollectorUrl(collectorUrl);
      store.setCortexUrl(cortexUrl);
      store.setWsUrl(wsUrl);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Invalid endpoint URL");
      return;
    }
    store.setApiKey(apiKey);
    store.setCortexApiKey(cortexApiKey);
    store.setActiveCollector(activeCollector);
    store.setActiveEnvironment(activeEnvironment);
    store.setAutoRefreshInterval(autoRefreshInterval);
    toast.success("Settings saved successfully");
  };

  const handleResetDefaults = () => {
    store.resetConnectionDefaults();
    setCollectorUrl("http://localhost:9308");
    setCortexUrl("http://localhost:9312");
    setWsUrl("ws://localhost:9308/ws/tail");
    setEndpointErrors({});
    setApiKey("");
    setCortexApiKey("");
    setActiveCollector("");
    setActiveEnvironment("all");
    setAutoRefreshInterval(0);
    toast.info("Connection settings reset to defaults");
  };

  return (
    <div className="space-y-6 max-w-4xl pb-16">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">System Settings</h1>
          <p className="text-sm text-muted-foreground">
            Configure Loza Collector data-plane, Cortex intelligence engine, tenancy, and UI preferences
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleResetDefaults} className="gap-1.5">
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </Button>
          <Button size="sm" onClick={handleSave} className="gap-1.5">
            <Save className="h-3.5 w-3.5" />
            Save Changes
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Collector Connection Card */}
        <Card className="bg-card border-border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <div className="h-7 w-7 rounded-md bg-primary/10 flex items-center justify-center text-primary">
                  <Server className="h-4 w-4" />
                </div>
                Loza Collector (:9308)
              </CardTitle>
              <LiveStatus
                as="div"
                politeness={collectorTest.tested && !collectorTest.ok ? "assertive" : "polite"}
                busy={collectorTest.testing}
              >
                {collectorTest.testing && (
                  <span className="sr-only">Testing Collector connection...</span>
                )}
                {collectorTest.tested && (
                  collectorTest.ok ? (
                    <Badge variant="default" className="text-xs rounded-full gap-1.5">
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                      {collectorTest.latencyMs}ms
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-xs rounded-full gap-1.5 bg-destructive/15 text-destructive border-destructive/30"
                    >
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-destructive" />
                      Offline
                    </Badge>
                  )
                )}
              </LiveStatus>
            </div>
            <CardDescription className="text-xs">
              Data-plane ingest, LQL execution, NDJSON tail, and schema registry
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField
              label="Collector HTTP URL"
              error={endpointErrors.collectorUrl}
              required
            >
              <Input
                value={collectorUrl}
                onChange={(e) => {
                  setCollectorUrl(e.target.value);
                  if (endpointErrors.collectorUrl) {
                    setEndpointErrors((prev) => ({ ...prev, collectorUrl: undefined }));
                  }
                }}
                placeholder="http://localhost:9308"
                className="font-mono text-sm"
              />
            </FormField>

            <FormField
              label="Scoped Collector Tenancy"
              description={
                <>
                  Routes queries to <code>/collectors/{activeCollector || "{id}"}/lql/query</code>
                </>
              }
            >
              <Input
                value={activeCollector}
                onChange={(e) => setActiveCollector(e.target.value)}
                placeholder="default (leave blank for unscoped root)"
                className="font-mono text-sm"
              />
            </FormField>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleTestCollector}
              disabled={collectorTest.testing}
              className="w-full gap-1.5"
            >
              {collectorTest.testing ? (
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {collectorTest.testing ? "Testing Collector..." : "Test Collector Ping"}
            </Button>
          </CardContent>
        </Card>
        <Card className="bg-card border-border md:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <div className="h-7 w-7 rounded-md bg-emerald-500/10 flex items-center justify-center text-emerald-400">
                <Layers className="h-4 w-4" />
              </div>
              Database Connections
            </CardTitle>
            <CardDescription className="text-xs">
              Collector-managed DuckDB, PostgreSQL, and ClickHouse targets. Credentials stay server-side.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <LiveStatus busy={databaseLoading}>
              {databaseLoading && (
                <p className="text-sm text-muted-foreground">Loading connections...</p>
              )}
              {!databaseLoading && databaseConnections.length === 0 && (
                <p className="text-sm text-muted-foreground">No configured database connections.</p>
              )}
            </LiveStatus>
            {databaseConnections.map((connection) => {
              const test = databaseTest[connection.name];
              return (
                <div key={connection.name} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
                  <input
                    type="radio"
                    name="active-database-connection"
                    checked={store.activeDatabaseConnection === connection.name}
                    onChange={() => store.setActiveDatabaseConnection(connection.name)}
                  />
                  <div className="min-w-48 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{connection.name}</span>
                      <Badge variant="outline" className="text-xs">{connection.backend}</Badge>
                      {connection.primary && <Badge className="text-xs">Primary</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {connection.path || [connection.host, connection.port].filter(Boolean).join(":") || "server-managed"}
                      {connection.database ? ` · ${connection.database}` : ""}
                    </p>
                  </div>
                  <Badge variant={connection.health === "healthy" ? "default" : "secondary"}>{connection.health}</Badge>
                  <LiveStatus
                    as="span"
                    politeness={test?.tested && !test.ok ? "assertive" : "polite"}
                    busy={test?.testing}
                    className="text-xs text-muted-foreground"
                  >
                    {test?.testing && <span className="sr-only">Testing {connection.name}...</span>}
                    {test?.tested && (
                      test.ok ? `${test.latencyMs}ms` : test.error || `HTTP ${test.status}`
                    )}
                  </LiveStatus>
                  <Button size="sm" variant="secondary" onClick={() => handleTestDatabase(connection.name)} disabled={test?.testing}>
                    {test?.testing ? "Testing..." : "Test"}
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>

        {/* Cortex Intelligence Card */}
        <Card className="bg-card border-border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <div className="h-7 w-7 rounded-md bg-purple-500/10 flex items-center justify-center text-purple-400">
                  <BrainCircuit className="h-4 w-4" />
                </div>
                Loza Cortex (:9312)
              </CardTitle>
              <LiveStatus
                as="div"
                politeness={cortexTest.tested && !cortexTest.ok ? "assertive" : "polite"}
                busy={cortexTest.testing}
              >
                {cortexTest.testing && (
                  <span className="sr-only">Testing Cortex connection...</span>
                )}
                {cortexTest.tested && (
                  cortexTest.ok ? (
                    <Badge variant="default" className="text-xs rounded-full gap-1.5">
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                      {cortexTest.latencyMs}ms
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-xs rounded-full gap-1.5 bg-destructive/15 text-destructive border-destructive/30"
                    >
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-destructive" />
                      Offline
                    </Badge>
                  )
                )}
              </LiveStatus>
            </div>
            <CardDescription className="text-xs">
              Autonomous incident reconstruction, causal graphs, and topology
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField
              label="Cortex HTTP URL"
              error={endpointErrors.cortexUrl}
              required
            >
              <Input
                value={cortexUrl}
                onChange={(e) => {
                  setCortexUrl(e.target.value);
                  if (endpointErrors.cortexUrl) {
                    setEndpointErrors((prev) => ({ ...prev, cortexUrl: undefined }));
                  }
                }}
                placeholder="http://localhost:9312"
                className="font-mono text-sm"
              />
            </FormField>

            <FormField
              label="WebSocket Stream URL"
              error={endpointErrors.wsUrl}
              required
            >
              <Input
                value={wsUrl}
                onChange={(e) => {
                  setWsUrl(e.target.value);
                  if (endpointErrors.wsUrl) {
                    setEndpointErrors((prev) => ({ ...prev, wsUrl: undefined }));
                  }
                }}
                placeholder="ws://localhost:9308/ws/tail"
                className="font-mono text-sm"
              />
            </FormField>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleTestCortex}
              disabled={cortexTest.testing}
              className="w-full gap-1.5"
            >
              {cortexTest.testing ? (
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BrainCircuit aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {cortexTest.testing ? "Testing Cortex..." : "Test Cortex Ping"}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Tenancy & Environment Card */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <div className="h-7 w-7 rounded-md bg-blue-500/10 flex items-center justify-center text-blue-400">
              <Layers className="h-4 w-4" />
            </div>
            Environment Tenancy & Authentication
          </CardTitle>
          <CardDescription className="text-xs">
            Collector tenancy headers (X-Loza-Env & Authorization) and a separate Cortex credential
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Target Environment
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(["all", "production", "staging", "dev"] as const).map((env) => (
                  <Button
                    key={env}
                    type="button"
                    variant={activeEnvironment === env ? "default" : "outline"}
                    size="sm"
                    onClick={() => setActiveEnvironment(env)}
                    className="capitalize text-xs"
                  >
                    {env}
                  </Button>
                ))}
              </div>
            </div>

            <FormField
              label={
                <span className="flex items-center gap-1.5">
                  <Key aria-hidden="true" className="h-3.5 w-3.5" />
                  API Token / Bearer Key
                </span>
              }
              description="Stored only for this browser session; never written to durable browser storage."
              className="space-y-2"
            >
              <Input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="lz_secret_••••••••••••"
                className="font-mono text-sm"
              />
            </FormField>
          </div>

          <FormField
            label={
              <span className="flex items-center gap-1.5">
                <BrainCircuit aria-hidden="true" className="h-3.5 w-3.5" />
                Cortex API Token (separate trust domain)
              </span>
            }
            description="Used only for Cortex requests. The collector key above is never forwarded to Cortex."
            className="space-y-2 border-t border-border pt-4"
          >
            <Input
              type="password"
              value={cortexApiKey}
              onChange={(e) => setCortexApiKey(e.target.value)}
              placeholder="Optional — distinct from the collector key"
              className="font-mono text-sm"
            />
          </FormField>
        </CardContent>
      </Card>

      {/* UI Preferences Card */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <div className="h-7 w-7 rounded-md bg-amber-500/10 flex items-center justify-center text-amber-400">
              <Palette className="h-4 w-4" />
            </div>
            Appearance & Refresh
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Theme
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { mode: "dark" as const, label: "Dark", icon: Moon },
                  { mode: "light" as const, label: "Light", icon: Sun },
                  { mode: "system" as const, label: "System", icon: Monitor },
                ].map(({ mode, label, icon: Icon }) => (
                  <Button
                    key={mode}
                    type="button"
                    variant={theme === mode ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setTheme(mode);
                      store.setTheme(mode);
                    }}
                    className="gap-1.5 text-xs"
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Auto-Refresh Interval
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {[
                  { value: 0, label: "Off" },
                  { value: 5, label: "5s" },
                  { value: 15, label: "15s" },
                  { value: 30, label: "30s" },
                  { value: 60, label: "1m" },
                ].map(({ value, label }) => (
                  <Button
                    key={value}
                    type="button"
                    variant={autoRefreshInterval === value ? "default" : "outline"}
                    size="sm"
                    onClick={() => setAutoRefreshInterval(value)}
                    className="text-xs"
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* About Lozana */}
      <Card className="bg-card/50 border-border">
        <CardContent className="py-4 flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary" />
            <span>Lozana Wide-Event Observability Suite</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              v{APP_VERSION}
            </Badge>
          </div>
          <span>Loza Ecosystem • Production Ready</span>
        </CardContent>
      </Card>
    </div>
  );
}
