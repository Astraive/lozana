import { useState, type FormEvent } from "react";
import {
  BellRing,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type {
  NotificationChannel,
  NotificationChannelInput,
  NotificationChannelType,
  NotificationDeliveryRecord,
} from "@/types/alerts";

interface NotificationChannelsTabProps {
  channels: NotificationChannel[];
  cortexSynced: boolean;
  onCreateChannel: (input: NotificationChannelInput) => Promise<NotificationChannel>;
  onUpdateChannel: (
    id: string,
    input: NotificationChannelInput,
  ) => Promise<NotificationChannel>;
  onDeleteChannel: (id: string) => Promise<void>;
  onTestChannel: (id: string) => Promise<NotificationDeliveryRecord>;
}

const CHANNEL_TYPE_META: Record<
  NotificationChannelType,
  { label: string; icon: typeof Webhook }
> = {
  slack: { label: "Slack", icon: MessageSquare },
  pagerduty: { label: "PagerDuty", icon: ShieldAlert },
  email: { label: "Email (SMTP)", icon: Mail },
  webhook: { label: "Webhook", icon: Webhook },
};

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function ChannelEditorForm({
  channel,
  onCancel,
  onSubmit,
}: {
  channel: NotificationChannel | null;
  onCancel: () => void;
  onSubmit: (input: NotificationChannelInput) => Promise<void>;
}) {
  const isEditing = channel !== null;
  const [name, setName] = useState(channel?.name ?? "");
  const [type, setType] = useState<NotificationChannelType>(
    channel?.type ?? "slack",
  );
  const [enabled, setEnabled] = useState(channel?.enabled ?? true);

  // Non-secret config fields
  const [slackChannel, setSlackChannel] = useState(
    String(channel?.config?.channel ?? ""),
  );
  const [pdSeverity, setPdSeverity] = useState(
    String(channel?.config?.severity ?? "critical"),
  );
  const [smtpHost, setSmtpHost] = useState(
    String(channel?.config?.smtp_host ?? ""),
  );
  const [smtpPort, setSmtpPort] = useState(
    String(channel?.config?.smtp_port ?? "587"),
  );
  const [smtpUsername, setSmtpUsername] = useState(
    String(channel?.config?.username ?? ""),
  );
  const [emailFrom, setEmailFrom] = useState(
    String(channel?.config?.from ?? ""),
  );
  const [emailTo, setEmailTo] = useState(
    Array.isArray(channel?.config?.to)
      ? (channel?.config?.to as string[]).join(", ")
      : String(channel?.config?.to ?? ""),
  );

  // Write-only secrets (blank on edit preserves existing secret in Cortex)
  const [webhookUrl, setWebhookUrl] = useState("");
  const [routingKey, setRoutingKey] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Channel name is required.");
      return;
    }

    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};

    if (type === "slack") {
      if (slackChannel.trim()) config.channel = slackChannel.trim();
      if (webhookUrl.trim()) {
        secrets.webhook_url = webhookUrl.trim();
      } else if (!isEditing) {
        setError("Slack Webhook URL is required.");
        return;
      }
    } else if (type === "pagerduty") {
      config.severity = pdSeverity;
      if (routingKey.trim()) {
        secrets.routing_key = routingKey.trim();
      } else if (!isEditing) {
        setError("PagerDuty Routing Key is required.");
        return;
      }
    } else if (type === "email") {
      if (!smtpHost.trim() || !emailTo.trim()) {
        setError("SMTP host and recipient email(s) are required.");
        return;
      }
      config.smtp_host = smtpHost.trim();
      config.smtp_port = Number(smtpPort) || 587;
      if (smtpUsername.trim()) config.username = smtpUsername.trim();
      if (emailFrom.trim()) config.from = emailFrom.trim();
      config.to = emailTo
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (smtpPassword.trim()) {
        secrets.password = smtpPassword.trim();
      }
    } else {
      if (webhookUrl.trim()) {
        secrets.url = webhookUrl.trim();
      } else if (!isEditing) {
        setError("Webhook URL is required.");
        return;
      }
      if (bearerToken.trim()) {
        secrets.bearer_token = bearerToken.trim();
      }
    }

    setError(null);
    setSaving(true);
    try {
      await onSubmit({
        name: trimmedName,
        type,
        enabled,
        config,
        secrets: Object.keys(secrets).length > 0 ? secrets : undefined,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save channel");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4 mt-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label
            htmlFor="channel-name"
            className="text-xs font-medium text-foreground"
          >
            Channel Name
          </label>
          <Input
            id="channel-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Slack #ops-alerts"
            autoFocus
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="channel-type"
            className="text-xs font-medium text-foreground"
          >
            Channel Type
          </label>
          <select
            id="channel-type"
            value={type}
            disabled={isEditing}
            onChange={(e) => setType(e.target.value as NotificationChannelType)}
            className={SELECT_CLASS}
          >
            <option value="slack">Slack</option>
            <option value="pagerduty">PagerDuty</option>
            <option value="email">Email (SMTP)</option>
            <option value="webhook">Webhook</option>
          </select>
        </div>
      </div>

      {type === "slack" && (
        <>
          <div className="space-y-1.5">
            <label
              htmlFor="slack-webhook"
              className="text-xs font-medium text-foreground"
            >
              Slack Incoming Webhook URL
            </label>
            <Input
              id="slack-webhook"
              type="password"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={
                isEditing
                  ? "•••••••• (leave blank to keep existing)"
                  : "https://hooks.slack.com/services/..."
              }
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="slack-channel"
              className="text-xs font-medium text-foreground"
            >
              Channel Label (Optional)
            </label>
            <Input
              id="slack-channel"
              value={slackChannel}
              onChange={(e) => setSlackChannel(e.target.value)}
              placeholder="#ops-alerts"
            />
          </div>
        </>
      )}

      {type === "pagerduty" && (
        <>
          <div className="space-y-1.5">
            <label
              htmlFor="pd-routing-key"
              className="text-xs font-medium text-foreground"
            >
              PagerDuty Events API v2 Routing Key
            </label>
            <Input
              id="pd-routing-key"
              type="password"
              value={routingKey}
              onChange={(e) => setRoutingKey(e.target.value)}
              placeholder={
                isEditing
                  ? "•••••••• (leave blank to keep existing)"
                  : "Enter routing key"
              }
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="pd-severity"
              className="text-xs font-medium text-foreground"
            >
              Default PagerDuty Severity
            </label>
            <select
              id="pd-severity"
              value={pdSeverity}
              onChange={(e) => setPdSeverity(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="critical">Critical</option>
              <option value="error">Error</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
          </div>
        </>
      )}

      {type === "email" && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1.5">
              <label
                htmlFor="smtp-host"
                className="text-xs font-medium text-foreground"
              >
                SMTP Host
              </label>
              <Input
                id="smtp-host"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.example.com"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="smtp-port"
                className="text-xs font-medium text-foreground"
              >
                Port
              </label>
              <Input
                id="smtp-port"
                type="number"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                placeholder="587"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="smtp-username"
                className="text-xs font-medium text-foreground"
              >
                SMTP Username
              </label>
              <Input
                id="smtp-username"
                value={smtpUsername}
                onChange={(e) => setSmtpUsername(e.target.value)}
                placeholder="alerts@example.com"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="smtp-password"
                className="text-xs font-medium text-foreground"
              >
                SMTP Password
              </label>
              <Input
                id="smtp-password"
                type="password"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder={isEditing ? "•••••••• (unchanged)" : "Optional"}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="email-from"
                className="text-xs font-medium text-foreground"
              >
                From Address
              </label>
              <Input
                id="email-from"
                value={emailFrom}
                onChange={(e) => setEmailFrom(e.target.value)}
                placeholder="alerts@loza.dev"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="email-to"
                className="text-xs font-medium text-foreground"
              >
                To Recipients (comma-separated)
              </label>
              <Input
                id="email-to"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="oncall@example.com, sre@example.com"
              />
            </div>
          </div>
        </div>
      )}

      {type === "webhook" && (
        <>
          <div className="space-y-1.5">
            <label
              htmlFor="webhook-url"
              className="text-xs font-medium text-foreground"
            >
              Destination Webhook URL
            </label>
            <Input
              id="webhook-url"
              type="password"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={
                isEditing
                  ? "•••••••• (leave blank to keep existing)"
                  : "https://api.example.com/webhooks/alerts"
              }
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="webhook-token"
              className="text-xs font-medium text-foreground"
            >
              Bearer Token (Optional)
            </label>
            <Input
              id="webhook-token"
              type="password"
              value={bearerToken}
              onChange={(e) => setBearerToken(e.target.value)}
              placeholder={isEditing ? "•••••••• (unchanged)" : "Optional auth token"}
            />
          </div>
        </>
      )}

      <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="accent-primary"
        />
        Channel enabled for alert delivery
      </label>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="pt-2 gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
          {isEditing ? "Save Channel" : "Create Channel"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NotificationChannelsTab({
  channels,
  cortexSynced,
  onCreateChannel,
  onUpdateChannel,
  onDeleteChannel,
  onTestChannel,
}: NotificationChannelsTabProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingChannel, setEditingChannel] =
    useState<NotificationChannel | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, NotificationDeliveryRecord>
  >({});

  const handleOpenCreate = () => {
    setEditingChannel(null);
    setEditorOpen(true);
  };

  const handleOpenEdit = (ch: NotificationChannel) => {
    setEditingChannel(ch);
    setEditorOpen(true);
  };

  const handleSave = async (input: NotificationChannelInput) => {
    if (editingChannel) {
      await onUpdateChannel(editingChannel.id, input);
      toast.success(`Updated channel "${input.name}"`);
    } else {
      await onCreateChannel(input);
      toast.success(`Created channel "${input.name}"`);
    }
    setEditorOpen(false);
  };

  const handleTest = async (ch: NotificationChannel) => {
    setTestingId(ch.id);
    try {
      const delivery = await onTestChannel(ch.id);
      setTestResults((prev) => ({ ...prev, [ch.id]: delivery }));
      if (delivery.status === "delivered") {
        toast.success(`Test notification delivered to "${ch.name}"`);
      } else {
        toast.error(
          `Test delivery failed for "${ch.name}": ${delivery.error || delivery.status}`,
        );
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : `Failed to test "${ch.name}"`,
      );
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (ch: NotificationChannel) => {
    try {
      await onDeleteChannel(ch.id);
      toast.success(`Deleted channel "${ch.name}"`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : `Failed to delete "${ch.name}"`,
      );
    }
  };

  return (
    <section aria-label="Notification Channels" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <BellRing className="h-4 w-4 text-primary" />
            Notification Channels
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Route firing and resolved alerts to Slack, PagerDuty, Email, or
            webhooks. Secrets are write-only and masked in responses.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          className="h-8 text-xs gap-1.5"
          disabled={!cortexSynced}
          onClick={handleOpenCreate}
        >
          <Plus className="h-3.5 w-3.5" />
          New Channel
        </Button>
      </div>

      {channels.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-foreground">
              No notification channels configured
            </p>
            <p className="text-xs text-muted-foreground">
              {cortexSynced
                ? "Add a Slack, PagerDuty, Email, or Webhook destination to receive alerts when monitors fire or resolve."
                : "Connect Cortex to configure and test server-side notification channels."}
            </p>
            {cortexSynced && (
              <Button
                type="button"
                size="sm"
                className="text-xs gap-1.5"
                onClick={handleOpenCreate}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Notification Channel
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {channels.map((ch) => {
            const meta = CHANNEL_TYPE_META[ch.type] ?? CHANNEL_TYPE_META.webhook;
            const Icon = meta.icon;
            const lastTest = testResults[ch.id];
            const isTesting = testingId === ch.id;

            return (
              <article
                key={ch.id}
                className="bg-card border border-border rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-foreground truncate">
                        {ch.name}
                      </h3>
                      <span className="text-[11px] text-muted-foreground">
                        {meta.label}
                      </span>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[11px]",
                      ch.enabled
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                        : "bg-muted/50 text-muted-foreground border-border",
                    )}
                  >
                    {ch.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </div>

                {/* Masked config preview */}
                <div className="bg-background/80 border border-border/70 rounded-lg px-3 py-2 text-xs font-mono space-y-1">
                  {Object.entries(ch.config).length === 0 ? (
                    <span className="text-muted-foreground">
                      {ch.hasSecret ? "Credentials stored (••••••••)" : "Default config"}
                    </span>
                  ) : (
                    Object.entries(ch.config).map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{k}:</span>
                        <span className="text-foreground truncate">
                          {Array.isArray(v) ? v.join(", ") : String(v)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {lastTest && (
                  <div
                    className={cn(
                      "flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border",
                      lastTest.status === "delivered"
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                        : "bg-destructive/10 border-destructive/30 text-destructive",
                    )}
                  >
                    {lastTest.status === "delivered" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {lastTest.status === "delivered"
                        ? `Delivered${lastTest.httpStatus ? ` (HTTP ${lastTest.httpStatus})` : ""}`
                        : `Failed: ${lastTest.error || lastTest.status}`}
                    </span>
                  </div>
                )}

                <div className="pt-2.5 border-t border-border/70 flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs gap-1.5"
                    disabled={!cortexSynced || isTesting}
                    onClick={() => void handleTest(ch)}
                  >
                    {isTesting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    Test Delivery
                  </Button>

                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      aria-label={`Edit ${ch.name}`}
                      disabled={!cortexSynced}
                      onClick={() => handleOpenEdit(ch)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${ch.name}`}
                      disabled={!cortexSynced}
                      onClick={() => void handleDelete(ch)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingChannel
                ? "Edit Notification Channel"
                : "New Notification Channel"}
            </DialogTitle>
            <DialogDescription>
              Configure an alert destination in Cortex. Webhook URLs, routing
              keys, and credentials are write-only and never returned in full.
            </DialogDescription>
          </DialogHeader>
          {editorOpen && (
            <ChannelEditorForm
              key={editingChannel?.id ?? "new-channel"}
              channel={editingChannel}
              onCancel={() => setEditorOpen(false)}
              onSubmit={handleSave}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
