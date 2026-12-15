import { useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  formatWindowLabel,
  hasLqlTimestampFilter,
  MONITOR_INTERVAL_OPTIONS,
  MONITOR_OPERATOR_OPTIONS,
  MONITOR_WINDOW_OPTIONS,
} from "@/lib/alerts-evaluator";
import type {
  AlertMonitor,
  AlertMonitorInput,
  MonitorOperator,
  MonitorSeverity,
  MonitorWindow,
  NotificationChannel,
} from "@/types/alerts";

interface MonitorEditorModalProps {
  open: boolean;
  monitor: AlertMonitor | null;
  channels: NotificationChannel[];
  cortexConnected: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: AlertMonitorInput, editingId: string | null) => void;
}

const SEVERITY_OPTIONS: { value: MonitorSeverity; label: string }[] = [
  { value: "critical", label: "Critical" },
  { value: "warning", label: "Warning" },
  { value: "info", label: "Info" },
];

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function MonitorEditorForm({
  monitor,
  channels,
  onOpenChange,
  onSave,
}: Omit<MonitorEditorModalProps, "open" | "cortexConnected">) {
  const [name, setName] = useState(monitor?.name ?? "");
  const [description, setDescription] = useState(monitor?.description ?? "");
  const [query, setQuery] = useState(
    monitor?.query ?? 'from events | where level = "error" | summarize count()',
  );
  const [operator, setOperator] = useState<MonitorOperator>(
    monitor?.operator ?? ">",
  );
  const [thresholdText, setThresholdText] = useState(
    monitor !== null ? String(monitor.threshold) : "10",
  );
  const [recoveryThresholdText, setRecoveryThresholdText] = useState(
    monitor?.recoveryThreshold !== null && monitor?.recoveryThreshold !== undefined
      ? String(monitor.recoveryThreshold)
      : "",
  );
  const [windowValue, setWindowValue] = useState<MonitorWindow>(
    monitor?.window ?? "5m",
  );
  const [intervalSeconds, setIntervalSeconds] = useState<number>(
    monitor?.intervalSeconds ?? 60,
  );
  const [severity, setSeverity] = useState<MonitorSeverity>(
    monitor?.severity ?? "warning",
  );
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>(
    monitor?.channelIds ?? [],
  );
  const [error, setError] = useState<string | null>(null);

  const isEditing = monitor !== null;
  const hasCustomTimestampFilter = hasLqlTimestampFilter(query);

  const toggleChannel = (id: string) => {
    setSelectedChannelIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedQuery = query.trim();
    const parsedThreshold = Number(thresholdText);

    if (!trimmedName) {
      setError("Monitor name is required.");
      return;
    }
    if (!trimmedQuery) {
      setError("LQL query is required.");
      return;
    }
    if (thresholdText.trim() === "" || !Number.isFinite(parsedThreshold)) {
      setError("Threshold must be a valid number.");
      return;
    }

    let parsedRecovery: number | null = null;
    if (recoveryThresholdText.trim() !== "") {
      const candidate = Number(recoveryThresholdText);
      if (!Number.isFinite(candidate)) {
        setError("Recovery threshold must be a valid number.");
        return;
      }
      parsedRecovery = candidate;
    }

    setError(null);
    onSave(
      {
        name: trimmedName,
        description: description.trim(),
        query: trimmedQuery,
        operator,
        threshold: parsedThreshold,
        recoveryThreshold: parsedRecovery,
        window: windowValue,
        intervalSeconds,
        severity,
        enabled: monitor?.enabled ?? true,
        icon: monitor?.icon ?? "bell",
        channelIds: selectedChannelIds,
      },
      monitor?.id ?? null,
    );
    onOpenChange(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 mt-2">
      <div className="space-y-1.5">
        <label
          htmlFor="monitor-name"
          className="text-xs font-medium text-foreground"
        >
          Monitor Name
        </label>
        <Input
          id="monitor-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Checkout Latency Spike"
          autoFocus
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="monitor-description"
          className="text-xs font-medium text-foreground"
        >
          Description
        </label>
        <Input
          id="monitor-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What condition does this monitor detect?"
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="monitor-query"
          className="text-xs font-medium text-foreground"
        >
          LQL Query
        </label>
        <Textarea
          id="monitor-query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          rows={3}
          className="font-mono text-xs"
          placeholder='from events | where level = "error" | summarize count()'
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <label
            htmlFor="monitor-operator"
            className="text-xs font-medium text-foreground"
          >
            Operator
          </label>
          <select
            id="monitor-operator"
            value={operator}
            onChange={(e) => setOperator(e.target.value as MonitorOperator)}
            className={SELECT_CLASS}
          >
            {MONITOR_OPERATOR_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="monitor-threshold"
            className="text-xs font-medium text-foreground"
          >
            Threshold
          </label>
          <Input
            id="monitor-threshold"
            type="number"
            step="any"
            value={thresholdText}
            onChange={(e) => setThresholdText(e.target.value)}
            placeholder="100"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="monitor-recovery-threshold"
            className="text-xs font-medium text-foreground"
          >
            Recovery Threshold
          </label>
          <Input
            id="monitor-recovery-threshold"
            type="number"
            step="any"
            value={recoveryThresholdText}
            onChange={(e) => setRecoveryThresholdText(e.target.value)}
            placeholder="Optional hysteresis"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <label
            htmlFor="monitor-window"
            className="text-xs font-medium text-foreground"
          >
            Time Window
          </label>
          <select
            id="monitor-window"
            value={windowValue}
            onChange={(e) => setWindowValue(e.target.value as MonitorWindow)}
            className={SELECT_CLASS}
          >
            {MONITOR_WINDOW_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="monitor-interval"
            className="text-xs font-medium text-foreground"
          >
            Evaluation Schedule
          </label>
          <select
            id="monitor-interval"
            value={String(intervalSeconds)}
            onChange={(e) => setIntervalSeconds(Number(e.target.value))}
            className={SELECT_CLASS}
          >
            {MONITOR_INTERVAL_OPTIONS.map((opt) => (
              <option key={opt.value} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="monitor-severity"
            className="text-xs font-medium text-foreground"
          >
            Severity
          </label>
          <select
            id="monitor-severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as MonitorSeverity)}
            className={SELECT_CLASS}
          >
            {SEVERITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p
        className={
          hasCustomTimestampFilter
            ? "text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-md px-3 py-2"
            : "text-xs text-muted-foreground"
        }
      >
        {hasCustomTimestampFilter ? (
          <>
            Query contains an explicit{" "}
            <code className="font-mono">timestamp</code> filter — its own time
            window will be used instead of the Time Window selector.
          </>
        ) : windowValue !== "none" ? (
          <>
            Effective window:{" "}
            <span className="font-medium text-foreground">
              {formatWindowLabel(windowValue)}
            </span>{" "}
            (injects{" "}
            <code className="font-mono">
              where timestamp &gt;= ago({windowValue})
            </code>{" "}
            on evaluation).
          </>
        ) : (
          <>
            Effective window:{" "}
            <span className="font-medium text-foreground">All time</span> (no
            automatic timestamp filter).
          </>
        )}
      </p>

      <div className="space-y-1.5">
        <span className="text-xs font-medium text-foreground block">
          Notification Channels
        </span>
        {channels.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-md border border-border/70 bg-muted/20 px-3 py-2">
            No notification channels configured yet. Add Slack, PagerDuty, Email,
            or Webhook channels in the Notification Channels tab.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {channels.map((ch) => {
              const checked = selectedChannelIds.includes(ch.id);
              return (
                <label
                  key={ch.id}
                  className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                    checked
                      ? "border-primary bg-primary/10 text-primary font-medium"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleChannel(ch.id)}
                    className="accent-primary"
                  />
                  <span>{ch.name}</span>
                  <span className="text-[10px] uppercase opacity-70">
                    {ch.type}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="pt-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button type="submit" size="sm">
          {isEditing ? "Save Changes" : "Create Monitor"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MonitorEditorModal({
  open,
  monitor,
  channels,
  cortexConnected,
  onOpenChange,
  onSave,
}: MonitorEditorModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {monitor ? "Edit LQL Monitor" : "New LQL Monitor"}
          </DialogTitle>
          <DialogDescription>
            {cortexConnected
              ? "Persisted in Cortex and evaluated continuously on schedule with rolling time windows and channel routing."
              : "Cortex is currently offline. Monitors created here can be dry-run locally against Loza Collector."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <MonitorEditorForm
            key={monitor?.id ?? "new-monitor"}
            monitor={monitor}
            channels={channels}
            onOpenChange={onOpenChange}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
