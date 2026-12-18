import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useInRouterContext, useSearchParams } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import { useDashboardStore } from "@/stores/dashboard.store";
import { useDocumentTitle } from "@/lib/document-title";
import { useAppStore } from "@/stores/app.store";
import { queryClient } from "@/lib/query-client";
import {
  parseTimeRangeFromSearchParams,
  timeRangeEquals,
  writeTimeRangeToSearchParams,
  type TimeRange,
} from "@/lib/time-range";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { AutoRefreshControl } from "@/components/common/AutoRefreshControl";
import { exportDashboardJson, importDashboardJson } from "@/lib/storage/dashboard-storage";
import { DashboardGrid } from "@/components/dashboard/DashboardGrid";
import { VariableBar } from "@/components/dashboard/VariableBar";
import { createDraftPanel } from "@/components/dashboard/new-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  LayoutGrid,
  Plus,
  Download,
  Upload,
  Copy,
  Trash2,
  Edit2,
  RotateCcw,
  Check,
  ChevronDown,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import type { Panel } from "@/types/dashboard";

const PanelEditorModal = lazy(() =>
  import("@/components/dashboard/PanelEditorModal").then((mod) => ({
    default: mod.PanelEditorModal,
  }))
);

function DashboardHeaderTimeControls({
  onRefresh,
  isRefreshing,
}: {
  onRefresh: () => void;
  isRefreshing: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);

  useEffect(() => {
    const urlRange = parseTimeRangeFromSearchParams(searchParams);
    const current = useAppStore.getState().timeRange;
    if (urlRange) {
      if (!timeRangeEquals(current, urlRange)) {
        setTimeRange(urlRange);
      }
      return;
    }
    setSearchParams(
      (prev) => writeTimeRangeToSearchParams(prev, current),
      { replace: true },
    );
  }, [searchParams, setSearchParams, setTimeRange]);

  const handleTimeRangeChange = useCallback(
    (nextRange: TimeRange) => {
      setTimeRange(nextRange);
      setSearchParams(
        (prev) => writeTimeRangeToSearchParams(prev, nextRange),
        { replace: true },
      );
    },
    [setTimeRange, setSearchParams],
  );

  return (
    <>
      <TimeRangePicker value={timeRange} onChange={handleTimeRangeChange} />
      <AutoRefreshControl onRefresh={onRefresh} isRefreshing={isRefreshing} />
    </>
  );
}

export default function DashboardsPage() {
  const inRouter = useInRouterContext();
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const queryScopeRevision = useAppStore((s) => s.queryScopeRevision);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const {
    dashboards,
    activeDashboardId,
    setActiveDashboardId,
    addDashboard,
    deleteDashboard,
    duplicateDashboard,
    resetToPresets,
    restoreStarterPresets,
    addPanelToActiveDashboard,
    isEditingLayout,
    setIsEditingLayout,
  } = useDashboardStore(
    useShallow((s) => ({
      dashboards: s.dashboards,
      activeDashboardId: s.activeDashboardId,
      setActiveDashboardId: s.setActiveDashboardId,
      addDashboard: s.addDashboard,
      deleteDashboard: s.deleteDashboard,
      duplicateDashboard: s.duplicateDashboard,
      resetToPresets: s.resetToPresets,
      restoreStarterPresets: s.restoreStarterPresets,
      addPanelToActiveDashboard: s.addPanelToActiveDashboard,
      isEditingLayout: s.isEditingLayout,
      setIsEditingLayout: s.setIsEditingLayout,
    }))
  );

  const activeDashboard =
    dashboards.find((d) => d.id === activeDashboardId) || dashboards[0];
  const customDashboardCount = dashboards.filter((d) => !d.isPreset).length;
  useDocumentTitle(
    activeDashboard?.title ? `${activeDashboard.title} - Dashboards` : undefined,
    "Dashboards",
  );

  // Modals state
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>();
  const [importJson, setImportJson] = useState("");
  const [importError, setImportError] = useState<string | undefined>();
  const [newPanelOpen, setNewPanelOpen] = useState(false);
  const [editingPanel, setEditingPanel] = useState<Panel | null>(null);

  const handleCreateDashboard = () => {
    if (!newTitle.trim()) {
      setTitleError("Enter a dashboard title before creating a dashboard.");
      return;
    }
    setTitleError(undefined);
    addDashboard({
      title: newTitle.trim(),
      description: newDescription.trim(),
      tags: ["custom"],
      variables: [
        {
          id: "var-service",
          name: "service",
          label: "Service",
          type: "query",
          query: "from events | distinct service",
          defaultValue: "all",
          includeAll: true,
        },
      ],
      panels: [],
    });
    setNewTitle("");
    setNewDescription("");
    setCreateOpen(false);
    toast.success("Created new dashboard");
  };

  const handleImportDashboard = () => {
    if (!importJson.trim()) {
      const message =
        'Paste a valid Lozana dashboard JSON object (containing "title" and "panels") before importing.';
      setImportError(message);
      toast.error(message);
      return;
    }
    try {
      const imported = importDashboardJson(importJson);
      addDashboard(imported);
      setImportJson("");
      setImportError(undefined);
      setImportOpen(false);
      toast.success(`Imported dashboard: ${imported.title}`);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : "Invalid JSON format";
      const message = `${detail}. Paste a valid exported Lozana dashboard JSON object with "title" and "panels".`;
      setImportError(message);
      toast.error(detail);
    }
  };

  const handleExportDashboard = () => {
    if (!activeDashboard) return;
    const json = exportDashboardJson(activeDashboard);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dashboard-${activeDashboard.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Dashboard JSON exported");
  };

  const handleAddNewPanel = () => {
    setEditingPanel(createDraftPanel());
    setNewPanelOpen(true);
  };

  const handleRestorePresetsOnly = () => {
    restoreStarterPresets();
    setResetConfirmOpen(false);
    toast.success("Restored starter presets while keeping custom dashboards");
  };

  const handleResetAllDashboards = () => {
    resetToPresets();
    setResetConfirmOpen(false);
    toast.success("Reset all dashboards to starter presets");
  };

  const handleRefreshAllPanels = () => {
    setIsRefreshing(true);
    void queryClient
      .invalidateQueries({ queryKey: ["scope", queryScopeRevision, "events"] })
      .finally(() => setIsRefreshing(false));
  };

  return (
    <>
      <h1 className="sr-only">{activeDashboard?.title || "Dashboards"}</h1>
      <div className="space-y-4 pb-16">
      {/* Top Header & Dashboard Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-8 w-8 shrink-0 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            <LayoutGrid className="h-4 w-4" />
          </div>

          {/* Active Dashboard Switcher Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger
              // eslint-disable-next-line jsx-a11y/control-has-associated-label -- Base UI render prop receives text children from DropdownMenuTrigger
              render={<Button variant="outline" size="sm" className="h-9 gap-2 text-sm font-semibold" />}
            >
              <span className="truncate max-w-[200px]">{activeDashboard?.title || "Dashboards"}</span>
              {activeDashboard?.isPreset && (
                <Badge variant="secondary" className="text-[10px] h-4 px-1 bg-primary/10 text-primary">
                  Preset
                </Badge>
              )}
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72 max-h-96 overflow-y-auto">
              <div className="p-2 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Select Dashboard ({dashboards.length})
              </div>
              <DropdownMenuSeparator />
              {dashboards.map((dash) => (
                <DropdownMenuItem
                  key={dash.id}
                  onClick={() => setActiveDashboardId(dash.id)}
                  className="flex items-center justify-between py-2 cursor-pointer"
                >
                  <div className="flex flex-col overflow-hidden mr-2">
                    <span className="font-semibold text-xs truncate">{dash.title}</span>
                    <span className="text-[10px] text-muted-foreground truncate">
                      {dash.panels.length} panels
                    </span>
                  </div>
                  {dash.id === activeDashboardId && <Check className="h-3.5 w-3.5 text-primary" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCreateOpen(true)} className="gap-2 text-xs">
                <Plus className="h-3.5 w-3.5" /> Create New Dashboard
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setImportOpen(true)} className="gap-2 text-xs">
                <Upload className="h-3.5 w-3.5" /> Import from JSON
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {activeDashboard?.description && (
            <p className="text-xs text-muted-foreground hidden 2xl:inline max-w-xs truncate">
              {activeDashboard.description}
            </p>
          )}
        </div>

        {/* Dashboard Actions Bar */}
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {inRouter ? (
            <DashboardHeaderTimeControls
              onRefresh={handleRefreshAllPanels}
              isRefreshing={isRefreshing}
            />
          ) : (
            <>
              <TimeRangePicker value={timeRange} onChange={setTimeRange} />
              <AutoRefreshControl
                onRefresh={handleRefreshAllPanels}
                isRefreshing={isRefreshing}
              />
            </>
          )}

          <div className="h-5 w-px bg-border mx-0.5 hidden sm:block" aria-hidden="true" />

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsEditingLayout(!isEditingLayout)}
            className={`h-8 text-xs gap-1.5 ${
              isEditingLayout ? "bg-primary/20 text-primary border-primary/40" : ""
            }`}
          >
            {isEditingLayout ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Edit2 className="h-3.5 w-3.5" />
            )}
            {isEditingLayout ? "Finish Editing" : "Edit Layout"}
          </Button>

          <Button size="sm" onClick={handleAddNewPanel} className="h-8 text-xs gap-1.5 bg-primary">
            <Plus className="h-3.5 w-3.5" />
            Add Panel
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              // eslint-disable-next-line jsx-a11y/control-has-associated-label -- Base UI render prop receives text children from DropdownMenuTrigger
              render={<Button variant="outline" size="sm" className="h-8 text-xs gap-1" />}
            >
              Actions <ChevronDown className="h-3 w-3 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 text-xs">
              <DropdownMenuItem onClick={handleExportDashboard} className="gap-2">
                <Download className="h-3.5 w-3.5" /> Export JSON
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => duplicateDashboard(activeDashboard.id)}
                className="gap-2"
              >
                <Copy className="h-3.5 w-3.5" /> Duplicate Dashboard
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setResetConfirmOpen(true)}
                className="gap-2 text-muted-foreground"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Starter Presets
              </DropdownMenuItem>
              {dashboards.length > 1 && !activeDashboard.isPreset && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => deleteDashboard(activeDashboard.id)}
                    className="gap-2 text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete Dashboard
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Dynamic Template Variables Bar */}
      {activeDashboard.variables && activeDashboard.variables.length > 0 && (
        <VariableBar variables={activeDashboard.variables} />
      )}

      {/* Responsive Dashboard Grid */}
      <DashboardGrid dashboard={activeDashboard} />

      {/* Create Dashboard Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) setTitleError(undefined);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Plus aria-hidden="true" className="h-4 w-4 text-primary" />
              Create Custom Dashboard
            </DialogTitle>
            <DialogDescription className="text-xs">
              Create a new empty dashboard grid with custom variables and panels
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <FormField
              label="Title"
              error={titleError}
              required
              className="space-y-1"
              labelClassName="text-xs font-semibold text-muted-foreground uppercase"
            >
              <Input
                value={newTitle}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                  if (titleError) setTitleError(undefined);
                }}
                placeholder="e.g. Payments & Checkout Reliability"
                className="text-xs"
              />
            </FormField>
            <FormField
              label="Description"
              className="space-y-1"
              labelClassName="text-xs font-semibold text-muted-foreground uppercase"
            >
              <Input
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Optional description"
                className="text-xs"
              />
            </FormField>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)} className="text-xs">
                Cancel
              </Button>
              <Button size="sm" onClick={handleCreateDashboard} className="text-xs">
                Create Dashboard
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Import Dashboard Modal */}
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) setImportError(undefined);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Upload aria-hidden="true" className="h-4 w-4 text-primary" />
              Import Dashboard JSON
            </DialogTitle>
            <DialogDescription className="text-xs">
              Paste a previously exported Lozana dashboard JSON definition
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <FormField
              label="Dashboard JSON"
              error={importError}
              required
              className="space-y-1"
              labelClassName="font-semibold"
            >
              <Textarea
                value={importJson}
                onChange={(e) => {
                  setImportJson(e.target.value);
                  if (importError) setImportError(undefined);
                }}
                placeholder="Paste JSON here..."
                className="font-mono text-xs h-48"
              />
            </FormField>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setImportOpen(false)} className="text-xs">
                Cancel
              </Button>
              <Button size="sm" onClick={handleImportDashboard} className="text-xs">
                Import
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reset Starter Presets Confirmation Dialog */}
      <Dialog open={resetConfirmOpen} onOpenChange={setResetConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Reset Starter Presets
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Resetting all dashboards replaces your saved dashboards with the default starter
              presets. You currently have{" "}
              <span className="font-semibold text-foreground">
                {customDashboardCount} custom {customDashboardCount === 1 ? "dashboard" : "dashboards"}
              </span>
              . You can restore starter presets without deleting custom dashboards, or perform a
              full reset.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2 pt-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setResetConfirmOpen(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRestorePresetsOnly}
              className="text-xs"
            >
              Restore Presets Only
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={handleResetAllDashboards}
              className="text-xs"
            >
              Reset All Dashboards
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Panel Editor Modal for adding new panel */}
      {newPanelOpen && (
        <Suspense fallback={null}>
          <PanelEditorModal
            panel={editingPanel}
            open={newPanelOpen}
            onOpenChange={(open) => {
              setNewPanelOpen(open);
              if (!open) setEditingPanel(null);
            }}
            onSave={(updated) => {
              const { id: _draftId, ...panelPayload } = updated;
              void _draftId;
              addPanelToActiveDashboard(panelPayload);
              setNewPanelOpen(false);
              setEditingPanel(null);
            }}
          />
        </Suspense>
      )}
      </div>
    </>
  );
}
