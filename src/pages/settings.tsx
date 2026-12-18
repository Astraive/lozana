import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ToggleButton } from "@/components/ui/toggle-button";
import { FormField } from "@/components/ui/form-field";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LiveStatus } from "@/components/ui/live-status";
import { useTheme } from "@/components/layout/theme-provider";
import { useAppStore } from "@/stores/app.store";
import { AUTO_REFRESH_OPTIONS } from "@/lib/time-range";
import { testCollectorConnection, testCortexConnection } from "@/lib/api/client";
import { validateEndpointUrl, type EndpointPurpose } from "@/lib/api/endpoint-policy";
import {
  clearRedirectTarget,
  readRedirectTarget,
  readRedirectTargetFromState,
  saveRedirectTarget,
} from "@/lib/auth/redirect";
import {
  listDatabaseConnections,
  testDatabaseConnection,
} from "@/lib/api/events";
import { isAbortError } from "@/lib/api/errors";
import { errorMessage } from "@/lib/page-logic";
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
  X,
  Zap,
  AlertTriangle,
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
  draftKeyVerified?: boolean;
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
  const dbRadioIdPrefix = useId();
  const envGroupLabelId = useId();
  const themeGroupLabelId = useId();
  const refreshGroupLabelId = useId();
  const location = useLocation();
  const navigate = useNavigate();

  const redirectFromState = readRedirectTargetFromState(location.state);
  const redirectTarget = readRedirectTarget(location.state);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (redirectFromState) {
      saveRedirectTarget(redirectFromState);
    }
  }, [redirectFromState]);

  const showOnboardingBanner = (!store.apiKey || Boolean(redirectTarget)) && !bannerDismissed;

  const [collectorUrl, setCollectorUrl] = useSynchronizedDraft(store.collectorUrl);
  const [cortexUrl, setCortexUrl] = useSynchronizedDraft(store.cortexUrl);
  const [wsUrl, setWsUrl] = useSynchronizedDraft(store.wsUrl);
  const [apiKey, setApiKey] = useSynchronizedDraft(store.apiKey);
  const [cortexApiKey, setCortexApiKey] = useSynchronizedDraft(store.cortexApiKey);
  const [activeCollector, setActiveCollector] = useSynchronizedDraft(store.activeCollector);
  const [activeEnvironment, setActiveEnvironment] = useSynchronizedDraft(store.activeEnvironment);
  const [autoRefreshInterval, setAutoRefreshInterval] = useSynchronizedDraft(store.autoRefreshInterval);
  const [endpointErrors, setEndpointErrors] = useState<EndpointFieldErrors>({});

  useEffect(() => {
    if (redirectTarget) {
      apiKeyInputRef.current?.focus();
    }
  }, [redirectTarget]);

  const [collectorTest, setCollectorTest] = useState<ConnectionTestState>({
    testing: false,
    tested: false,
    ok: false,
    latencyMs: 0,
    status: 0,
  });

  const [databaseConnections, setDatabaseConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [databaseLoading, setDatabaseLoading] = useState(false);
  const [databaseError, setDatabaseError] = useState<unknown>(null);
  const [databaseRetry, setDatabaseRetry] = useState(0);
  const [databaseTest, setDatabaseTest] = useState<Record<string, ConnectionTestState>>({});
  useEffect(() => {
    const controller = new AbortController();
    setDatabaseLoading(true);
    setDatabaseError(null);
    listDatabaseConnections(controller.signal)
      .then((connections) => {
        if (!controller.signal.aborted) {
          setDatabaseConnections(connections);
          setDatabaseError(null);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setDatabaseConnections([]);
        setDatabaseError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setDatabaseLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [store.collectorUrl, store.activeCollector, store.activeEnvironment, store.apiKey, databaseRetry]);

  const [cortexTest, setCortexTest] = useState<ConnectionTestState>({
    testing: false,
    tested: false,
    ok: false,
    latencyMs: 0,
    status: 0,
  });


  const handleTestCollector = async () => {
    setCollectorTest((s) => ({ ...s, testing: true, tested: false, draftKeyVerified: false }));
    const trimmedDraftKey = apiKey.trim();
    const isDraftKey = trimmedDraftKey.length > 0 && trimmedDraftKey !== store.apiKey;
    const result = await testCollectorConnection({
      url: collectorUrl,
      apiKey,
      activeCollector,
      activeEnvironment,
    });
    setCollectorTest({
      testing: false,
      tested: true,
      ok: result.ok,
      latencyMs: result.latencyMs,
      status: result.status,
      error: result.error,
      draftKeyVerified: result.ok && isDraftKey,
    });
    if (result.ok) {
      toast.success(`Collector online (${result.latencyMs}ms)`);
    } else if (result.status === 401 || result.status === 403) {
      toast.error(`Collector unauthorized (HTTP ${result.status}): check your API key`);
    } else {
      toast.error(`Collector connection failed: ${result.error || "Offline"}`);
    }
  };

  const handleTestCortex = async () => {
    setCortexTest((s) => ({ ...s, testing: true, tested: false }));
    const result = await testCortexConnection({
      url: cortexUrl,
      apiKey: cortexApiKey,
    });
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
    const trimmedApiKey = apiKey.trim();
    const trimmedCortexKey = cortexApiKey.trim();
    const requireCollectorTls = Boolean(trimmedApiKey);
    const requireCortexTls = Boolean(trimmedApiKey) || Boolean(trimmedCortexKey);
    const nextErrors: EndpointFieldErrors = {
      collectorUrl: validateSettingsEndpoint(
        collectorUrl,
        "http",
        "http://localhost:9308",
        requireCollectorTls
      ),
      cortexUrl: validateSettingsEndpoint(
        cortexUrl,
        "http",
        "http://localhost:9312",
        requireCortexTls
      ),
      wsUrl: validateSettingsEndpoint(
        wsUrl,
        "websocket",
        "ws://localhost:9308/ws/tail",
        requireCollectorTls
      ),
    };

    const firstError = nextErrors.collectorUrl || nextErrors.cortexUrl || nextErrors.wsUrl;
    if (firstError) {
      setEndpointErrors(nextErrors);
      toast.error(firstError);
      return;
    }

    setEndpointErrors({});
    try {
      validateEndpointUrl(collectorUrl.trim().replace(/\/+$/, ""), {
        purpose: "http",
        requireTls: requireCollectorTls,
      });
      validateEndpointUrl(cortexUrl.trim().replace(/\/+$/, ""), {
        purpose: "http",
        requireTls: requireCortexTls,
      });
      validateEndpointUrl(wsUrl.trim(), {
        purpose: "websocket",
        requireTls: requireCollectorTls,
      });
      store.setApiKey(apiKey);
      store.setCollectorUrl(collectorUrl);
      store.setCortexUrl(cortexUrl);
      store.setWsUrl(wsUrl);
      store.setCortexApiKey(cortexApiKey);
      store.setActiveCollector(activeCollector);
      store.setActiveEnvironment(activeEnvironment);
      store.setAutoRefreshInterval(autoRefreshInterval);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Invalid endpoint URL");
      return;
    }

    if (redirectTarget) {
      if (trimmedApiKey) {
        clearRedirectTarget();
        toast.success("Settings saved successfully");
        navigate(redirectTarget, { replace: true });
      } else {
        toast.info(`Settings saved. Enter a Collector API key to open ${redirectTarget}.`);
        apiKeyInputRef.current?.focus();
      }
      return;
    }

    toast.success("Settings saved successfully");
  };

  const handleResetDefaults = () => {
    store.resetConnectionDefaults();
    const resetState = useAppStore.getState();
    setCollectorUrl(resetState.collectorUrl);
    setCortexUrl(resetState.cortexUrl);
    setWsUrl(resetState.wsUrl);
    setEndpointErrors({});
    setApiKey("");
    setCortexApiKey("");
    setActiveCollector("");
    setActiveEnvironment("all");
    setAutoRefreshInterval(0);
    store.setAutoRefreshInterval(0);
    toast.info("Connection settings reset to defaults");
  };

  return (
    <div className="space-y-6 max-w-4xl pb-16">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">System Settings</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Configure Loza Collector data-plane, Cortex intelligence engine, tenancy, and UI preferences
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={handleResetDefaults} className="gap-1.5">
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </Button>
          <Button size="sm" onClick={handleSave} className="gap-1.5">
            <Save className="h-3.5 w-3.5" />
            {redirectTarget ? "Save & Continue" : "Save Changes"}
          </Button>
        </div>
      </div>

      {showOnboardingBanner && (
        <section
          aria-label="Collector Connection Onboarding"
          className="w-full rounded-lg bg-status-accent-surface border border-status-accent-border px-4 py-3.5 flex items-center justify-between gap-3.5"
        >
          <div role="status" className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="mt-0.5 sm:mt-0 h-8 w-8 rounded-md bg-status-accent-surface border border-status-accent-border flex items-center justify-center text-status-accent shrink-0">
              <Key className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">
                Connect your Loza Collector to continue
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5 break-words">
                {redirectTarget ? (
                  <>
                    A collector API key is required for this browser session. Enter your token below and save to return to{" "}
                    <code className="font-mono text-status-accent break-all">
                      {redirectTarget}
                    </code>
                  </>
                ) : (
                  "A collector API key is required for this browser session to query events, inspect traces, and view dashboards."
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setBannerDismissed(true)}
            aria-label="Dismiss onboarding banner"
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Row 1 Left: Collector Authentication Card (promoted above the fold) */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2">
              <div className="h-7 w-7 rounded-md bg-status-info-surface border border-status-info-border flex items-center justify-center text-status-info">
                <Key className="h-4 w-4" />
              </div>
              Collector Authentication
            </CardTitle>
            <CardDescription className="text-xs">
              Required for operational routes. Stored only for this browser session.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <FormField
                id="collector-api-token"
                label={
                  <span className="flex items-center gap-1.5">
                    <Key aria-hidden="true" className="h-3.5 w-3.5" />
                    API Token / Bearer Key
                  </span>
                }
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
                description="Stored only for this browser session; never written to durable browser storage."
              >
                <Input
                  ref={apiKeyInputRef}
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && redirectTarget) {
                      e.preventDefault();
                      handleSave();
                    }
                  }}
                  placeholder="lz_secret_••••••••••••"
                  className={
                    redirectTarget && !store.apiKey
                      ? "font-mono text-sm border-primary ring-2 ring-primary/25"
                      : "font-mono text-sm"
                  }
                />
              </FormField>

              <FormField
                id="cortex-api-token"
                label={
                  <span className="flex items-center gap-1.5">
                    <BrainCircuit aria-hidden="true" className="h-3.5 w-3.5" />
                    Cortex API Token (separate trust domain)
                  </span>
                }
                className="border-t border-border pt-4"
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
                description="Used only for Cortex requests. The collector key above is never forwarded to Cortex."
              >
                <Input
                  type="password"
                  value={cortexApiKey}
                  onChange={(e) => setCortexApiKey(e.target.value)}
                  placeholder="Optional — distinct from the collector key"
                  className="font-mono text-sm"
                />
              </FormField>
            </div>
          </CardContent>
        </Card>

        {/* Row 1 Right: Collector Connection Card */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2 whitespace-nowrap">
                <div className="h-7 w-7 rounded-md bg-primary/10 flex items-center justify-center text-primary shrink-0">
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
                    <Badge
                      variant="success"
                      className="gap-1.5 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0"
                    >
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-status-success shrink-0"
                      />
                      {collectorTest.draftKeyVerified
                        ? `${collectorTest.latencyMs}ms · Draft key verified`
                        : `${collectorTest.latencyMs}ms`}
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="text-xs whitespace-nowrap shrink-0">
                      {collectorTest.status === 401 || collectorTest.status === 403
                        ? "Unauthorized"
                        : "Offline"}
                    </Badge>
                  )
                )}
              </LiveStatus>
            </div>
            <CardDescription className="text-xs">
              Data-plane ingest, LQL execution, NDJSON tail, and schema registry
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <FormField
                id="collector-http-url"
                label="Collector HTTP URL"
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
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
                id="collector-tenancy"
                label="Scoped Collector Tenancy"
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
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
            </div>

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

        {/* Row 2 Left: Cortex Intelligence Card */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2">
                <div className="h-7 w-7 rounded-md bg-status-accent-surface border border-status-accent-border flex items-center justify-center text-status-accent">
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
          <CardContent className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <FormField
                id="cortex-http-url"
                label="Cortex HTTP URL"
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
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
                id="ws-stream-url"
                label="WebSocket Stream URL"
                labelClassName="text-xs font-medium text-muted-foreground uppercase tracking-wider"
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
            </div>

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

        {/* Row 2 Right: Environment & Tenancy Card */}
        <Card className="bg-card border-border flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2">
              <div className="h-7 w-7 rounded-md bg-status-info-surface border border-status-info-border flex items-center justify-center text-status-info">
                <Layers className="h-4 w-4" />
              </div>
              Environment & Tenancy
            </CardTitle>
            <CardDescription className="text-xs">
              Scopes collector queries with the X-Loza-Env tenancy header
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <span
                id={envGroupLabelId}
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider block"
              >
                Target Environment
              </span>
              <div role="group" aria-labelledby={envGroupLabelId} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(["all", "production", "staging", "dev"] as const).map((env) => (
                  <ToggleButton
                    key={env}
                    pressed={activeEnvironment === env}
                    variant={activeEnvironment === env ? "default" : "outline"}
                    size="sm"
                    onClick={() => setActiveEnvironment(env)}
                    className="capitalize text-xs"
                  >
                    {env}
                  </ToggleButton>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Applied to collector requests via <code className="font-mono">X-Loza-Env</code>; never forwarded to Cortex.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Row 3 Full-Width: Database Connections Card */}
        <Card className="bg-card border-border md:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2">
              <div className="h-7 w-7 rounded-md bg-status-success-surface border border-status-success-border flex items-center justify-center text-status-success">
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
              {!databaseLoading && !databaseError && databaseConnections.length === 0 && (
                <p className="text-sm text-muted-foreground">No configured database connections.</p>
              )}
            </LiveStatus>
            {!databaseLoading && databaseError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle aria-hidden="true" className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-destructive leading-snug">
                      Failed to load database connections
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {errorMessage(databaseError)}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDatabaseRetry((retry) => retry + 1)}
                  className="shrink-0"
                >
                  Retry
                </Button>
              </div>
            ) : !databaseLoading && databaseConnections.length > 0 ? (
              <fieldset className="space-y-3">
                <legend className="sr-only">Active database connection</legend>
                {databaseConnections.map((connection) => {
                  const test = databaseTest[connection.name];
                  const radioId = `${dbRadioIdPrefix}-${connection.name}`;
                  return (
                    <div key={connection.name} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
                      <input
                        id={radioId}
                        type="radio"
                        name="active-database-connection"
                        checked={store.activeDatabaseConnection === connection.name}
                        onChange={() => store.setActiveDatabaseConnection(connection.name)}
                      />
                      <div className="min-w-48 flex-1">
                        <div className="flex items-center gap-2">
                          <Label htmlFor={radioId} className="font-medium text-sm text-foreground cursor-pointer">
                            {connection.name}
                          </Label>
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
                          test.ok
                            ? `${test.latencyMs}ms`
                            : `${test.error || `HTTP ${test.status}`} (${test.latencyMs}ms)`
                        )}
                      </LiveStatus>
                      <Button size="sm" variant="secondary" onClick={() => handleTestDatabase(connection.name)} disabled={test?.testing}>
                        {test?.testing ? "Testing..." : "Test"}
                      </Button>
                    </div>
                  );
                })}
              </fieldset>
            ) : null}
          </CardContent>
        </Card>
      </div>
      {/* UI Preferences Card */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle as="h2" className="text-base font-semibold flex items-center gap-2">
            <div className="h-7 w-7 rounded-md bg-status-warning-surface border border-status-warning-border flex items-center justify-center text-status-warning">
              <Palette className="h-4 w-4" />
            </div>
            Appearance & Refresh
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span
                id={themeGroupLabelId}
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider block"
              >
                Theme
              </span>
              <div role="group" aria-labelledby={themeGroupLabelId} className="grid grid-cols-3 gap-2">
                {[
                  { mode: "dark" as const, label: "Dark", icon: Moon },
                  { mode: "light" as const, label: "Light", icon: Sun },
                  { mode: "system" as const, label: "System", icon: Monitor },
                ].map(({ mode, label, icon: Icon }) => (
                  <ToggleButton
                    key={mode}
                    pressed={theme === mode}
                    variant={theme === mode ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setTheme(mode);
                      store.setTheme(mode);
                    }}
                    className="gap-1.5 text-xs"
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {label}
                  </ToggleButton>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span
                id={refreshGroupLabelId}
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider block"
              >
                Auto-Refresh Interval
              </span>
              <div role="group" aria-labelledby={refreshGroupLabelId} className="grid grid-cols-5 gap-1.5">
                {AUTO_REFRESH_OPTIONS.map(({ value, label }) => (
                  <ToggleButton
                    key={value}
                    pressed={autoRefreshInterval === value}
                    variant={autoRefreshInterval === value ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setAutoRefreshInterval(value);
                      store.setAutoRefreshInterval(value);
                    }}
                    className="text-xs"
                  >
                    {label}
                  </ToggleButton>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* About Lozana */}
      <Card className="bg-card/50 border-border">
        <CardContent className="py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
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
