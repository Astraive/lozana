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
  MONITOR_OPERATOR_OPTIONS,
  MONITOR_WINDOW_OPTIONS,
} from "@/lib/alerts-evaluator";
import type {
  AlertMonitor,
  AlertMonitorInput,
  MonitorOperator,
  MonitorSeverity,
  MonitorWindow,
} from "@/types/alerts";

interface MonitorEditorModalProps {
  open: boolean;
  monitor: AlertMonitor | null;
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
  onOpenChange,
  onSave,
}: Omit<MonitorEditorModalProps, "open">) {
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
  const [windowValue, setWindowValue] = useState<MonitorWindow>(
    monitor?.window ?? "5m",
  );
  const [severity, setSeverity] = useState<MonitorSeverity>(
    monitor?.severity ?? "warning",
  );
  const [error, setError] = useState<string | null>(null);

  const isEditing = monitor !== null;
  const hasCustomTimestampFilter = hasLqlTimestampFilter(query);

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

    setError(null);
    onSave(
      {
        name: trimmedName,
        description: description.trim(),
        query: trimmedQuery,
        operator,
        threshold: parsedThreshold,
        window: windowValue,
        severity,
        enabled: monitor?.enabled ?? true,
        icon: monitor?.icon ?? "bell",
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
  onOpenChange,
  onSave,
}: MonitorEditorModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {monitor ? "Edit LQL Monitor" : "New LQL Monitor"}
          </DialogTitle>
          <DialogDescription>
            Monitors are saved locally in this browser and evaluated on demand
            against Loza Collector.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <MonitorEditorForm
            key={monitor?.id ?? "new-monitor"}
            monitor={monitor}
            onOpenChange={onOpenChange}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
