import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useSavedQueriesStore,
  type ExploreViewMode,
  type SavedQuery,
} from "@/stores/saved-queries.store";
import { useQueryStore } from "@/stores/query.store";
import { useDashboardStore } from "@/stores/dashboard.store";
import type { PanelType } from "@/types/dashboard";
import { cn } from "@/lib/utils";
import {
  Plus,
  Trash2,
  Play,
  Bookmark,
  Search,
  BookmarkCheck,
  Pencil,
  LayoutDashboard,
  Compass,
} from "lucide-react";
import { toast } from "sonner";

const VIEW_MODE_LABELS: Record<ExploreViewMode, string> = {
  table: "Table",
  timeseries: "Time Series",
  bar: "Bar",
  pie: "Pie",
  json: "JSON",
};

function viewModeToPanelType(viewMode: ExploreViewMode): PanelType {
  switch (viewMode) {
    case "timeseries":
      return "timeseries";
    case "bar":
      return "bar";
    case "pie":
      return "pie";
    default:
      return "table";
  }
}

/* -- Page ------------------------------------------------------------------ */

export default function QueriesPage() {
  const navigate = useNavigate();
  const { queries, addSavedQuery, updateSavedQuery, deleteSavedQuery } =
    useSavedQueriesStore();
  const addTab = useQueryStore((s) => s.addTab);
  const {
    dashboards,
    activeDashboardId,
    setActiveDashboardId,
    addPanelToActiveDashboard,
  } = useDashboardStore();

  // Create / Edit dialog state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formLql, setFormLql] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formViewMode, setFormViewMode] = useState<ExploreViewMode>("table");

  // Explicit opt-in Add to Dashboard dialog state
  const [dashboardTargetQuery, setDashboardTargetQuery] = useState<SavedQuery | null>(null);
  const [selectedDashboardId, setSelectedDashboardId] = useState<string>(
    activeDashboardId || dashboards[0]?.id || ""
  );

  const [searchFilter, setSearchFilter] = useState("");

  const openCreateDialog = () => {
    setEditingId(null);
    setFormTitle("");
    setFormLql("");
    setFormDescription("");
    setFormViewMode("table");
    setEditorOpen(true);
  };

  const openEditDialog = (saved: SavedQuery) => {
    setEditingId(saved.id);
    setFormTitle(saved.title);
    setFormLql(saved.query);
    setFormDescription(saved.description ?? "");
    setFormViewMode(saved.viewMode);
    setEditorOpen(true);
  };

  const handleSaveForm = () => {
    if (!formTitle.trim() || !formLql.trim()) return;
    if (editingId) {
      updateSavedQuery(editingId, {
        title: formTitle,
        query: formLql,
        description: formDescription,
        viewMode: formViewMode,
      });
      toast.success(`Updated "${formTitle.trim()}"`);
    } else {
      addSavedQuery({
        title: formTitle,
        query: formLql,
        description: formDescription,
        viewMode: formViewMode,
      });
      toast.success(`Saved "${formTitle.trim()}" to library`);
    }
    setEditorOpen(false);
  };

  const handleOpenInNewTab = (saved: SavedQuery) => {
    const tabId = addTab(saved.query, saved.title, {
      activeView: saved.viewMode,
    });
    navigate("/explore", { state: { runTabId: tabId } });
  };

  const handleDelete = (saved: SavedQuery) => {
    deleteSavedQuery(saved.id);
    toast.success(`Deleted "${saved.title}" from saved queries`);
  };

  const openAddToDashboardDialog = (saved: SavedQuery) => {
    setDashboardTargetQuery(saved);
    setSelectedDashboardId(activeDashboardId || dashboards[0]?.id || "");
  };

  const handleConfirmAddToDashboard = () => {
    if (!dashboardTargetQuery) return;
    const targetId = selectedDashboardId || activeDashboardId || dashboards[0]?.id;
    if (targetId && targetId !== activeDashboardId) {
      setActiveDashboardId(targetId);
    }
    addPanelToActiveDashboard({
      title: dashboardTargetQuery.title,
      type: viewModeToPanelType(dashboardTargetQuery.viewMode),
      query: dashboardTargetQuery.query,
      description: dashboardTargetQuery.description,
      position: { x: 0, y: 0, w: 6, h: 4 },
    });
    const targetDash = dashboards.find((d) => d.id === targetId);
    toast.success(
      `Added "${dashboardTargetQuery.title}" to ${targetDash?.title ?? "dashboard"}`
    );
    setDashboardTargetQuery(null);
  };

  const filteredQueries = queries.filter((q) => {
    if (!searchFilter.trim()) return true;
    const term = searchFilter.toLowerCase();
    return (
      q.title.toLowerCase().includes(term) ||
      q.query.toLowerCase().includes(term) ||
      (q.description?.toLowerCase().includes(term) ?? false)
    );
  });

  return (
    <div className="space-y-6">
      {/* -- Header -------------------------------------------------------- */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Saved Queries</h1>
          <p className="text-sm text-muted-foreground">
            Dedicated library of reusable LQL queries stored locally in your browser
          </p>
        </div>
        <Button
          onClick={openCreateDialog}
          className="inline-flex items-center gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          Save Query
        </Button>
      </div>

      {/* -- Create / Edit Dialog ------------------------------------------ */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="bg-card border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-primary" />
              {editingId ? "Edit Saved Query" : "Save Query"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-2">
              <label
                htmlFor="saved-query-name"
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
              >
                Query Name
              </label>
              <Input
                id="saved-query-name"
                placeholder="Recent errors"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                className="focus-visible:ring-primary/30"
              />
            </div>
            <div className="space-y-2">
              <label
                htmlFor="saved-query-description"
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
              >
                Description (Optional)
              </label>
              <Input
                id="saved-query-description"
                placeholder="Short note on when to use this query"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                className="focus-visible:ring-primary/30"
              />
            </div>
            <div className="space-y-2">
              <label
                htmlFor="saved-query-view-mode"
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
              >
                Default View Mode
              </label>
              <select
                id="saved-query-view-mode"
                value={formViewMode}
                onChange={(e) => setFormViewMode(e.target.value as ExploreViewMode)}
                className="w-full h-9 rounded-md border border-border bg-background px-3 text-sm"
              >
                {(Object.keys(VIEW_MODE_LABELS) as ExploreViewMode[]).map((mode) => (
                  <option key={mode} value={mode}>
                    {VIEW_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="saved-query-lql"
                className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
              >
                LQL Query
              </label>
              <Textarea
                id="saved-query-lql"
                className="w-full h-24 bg-background border-border font-mono text-sm resize-none focus-visible:ring-primary/30"
                placeholder='from events | where level = "error" | limit 10'
                value={formLql}
                onChange={(e) => setFormLql(e.target.value)}
              />
            </div>
            <Button
              onClick={handleSaveForm}
              disabled={!formTitle.trim() || !formLql.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90 font-medium w-full"
            >
              {editingId ? "Save Changes" : "Save to Library"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* -- Explicit Opt-In Add to Dashboard Dialog ----------------------- */}
      <Dialog
        open={dashboardTargetQuery !== null}
        onOpenChange={(open) => {
          if (!open) setDashboardTargetQuery(null);
        }}
      >
        <DialogContent className="bg-card border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LayoutDashboard className="h-4 w-4 text-primary" />
              Add Query to Dashboard
            </DialogTitle>
          </DialogHeader>
          {dashboardTargetQuery && (
            <div className="space-y-4 pt-2">
              <p className="text-xs text-muted-foreground">
                Create a dashboard panel from{" "}
                <span className="font-medium text-foreground">
                  {dashboardTargetQuery.title}
                </span>
                . Your saved query remains independent in the library.
              </p>
              <div className="space-y-2">
                <label
                  htmlFor="target-dashboard-select"
                  className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
                >
                  Target Dashboard
                </label>
                <select
                  id="target-dashboard-select"
                  value={selectedDashboardId}
                  onChange={(e) => setSelectedDashboardId(e.target.value)}
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-sm"
                >
                  {dashboards.map((dash) => (
                    <option key={dash.id} value={dash.id}>
                      {dash.title} ({dash.panels.length} panels)
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDashboardTargetQuery(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={handleConfirmAddToDashboard}
                  disabled={dashboards.length === 0}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  Add Panel
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* -- Search -------------------------------------------------------- */}
      {queries.length > 0 && (
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Filter saved queries..."
            aria-label="Filter saved queries"
            className="h-10 text-sm bg-card border-border pl-9 focus-visible:ring-primary/30"
          />
        </div>
      )}

      {/* -- Queries ------------------------------------------------------- */}
      {queries.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="flex flex-col items-center justify-center py-20 text-center px-4">
            <div className="h-16 w-16 rounded-full bg-muted/30 flex items-center justify-center mb-4">
              <Bookmark className="h-7 w-7 text-muted-foreground/40" />
            </div>
            <p className="text-sm font-medium text-foreground mb-1">
              No saved queries yet
            </p>
            <p className="text-xs text-muted-foreground max-w-md mb-6">
              Save frequently-used LQL queries from the Explore page or create one
              here. Saved queries live in their own library and never modify your
              dashboards.
            </p>
            <div className="flex items-center gap-2.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("/explore")}
                className="gap-1.5"
              >
                <Compass className="h-3.5 w-3.5" />
                Open Explore
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : filteredQueries.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <Search className="h-8 w-8 text-muted-foreground/30 mb-3" />
            <p className="text-sm font-medium text-muted-foreground mb-1">
              No matching queries
            </p>
            <p className="text-xs text-muted-foreground/60">
              Try adjusting your search filter
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {filteredQueries.map((saved, i) => (
            <Card
              key={saved.id}
              className={cn(
                "bg-card border-border hover:border-border/60 transition-all group"
              )}
            >
              <CardContent className="p-4">
                <div className="flex items-center gap-4">
                  {/* Index */}
                  <div className="h-8 w-8 rounded-md bg-accent/10 flex items-center justify-center shrink-0">
                    <span className="text-xs font-mono font-bold text-accent">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <BookmarkCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="text-sm font-medium truncate">
                        {saved.title}
                      </span>
                      <Badge variant="outline" className="text-[10px] h-4 px-1.5 font-mono">
                        {VIEW_MODE_LABELS[saved.viewMode] ?? saved.viewMode}
                      </Badge>
                    </div>
                    {saved.description && (
                      <p className="text-xs text-muted-foreground mb-1 pl-5 truncate">
                        {saved.description}
                      </p>
                    )}
                    <code className="text-xs font-mono text-muted-foreground block truncate pl-5">
                      {saved.query}
                    </code>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenInNewTab(saved)}
                      className="h-7 text-xs border-primary/40 text-violet-300 hover:bg-primary/15 hover:text-violet-200 gap-1"
                    >
                      <Play className="h-3 w-3" />
                      Open in Explore
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openAddToDashboardDialog(saved)}
                      className="h-7 text-xs gap-1"
                      title="Add to Dashboard"
                    >
                      <LayoutDashboard className="h-3 w-3" />
                      Add to Dashboard
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit ${saved.title}`}
                      className="h-7 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => openEditDialog(saved)}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${saved.title}`}
                      className="h-7 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      onClick={() => handleDelete(saved)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
