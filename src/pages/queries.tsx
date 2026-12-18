import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import { useDashboardStore } from "@/stores/dashboard.store";
import {
  useSavedQueriesStore,
  type ExploreViewMode,
  type SavedQuery,
} from "@/stores/saved-queries.store";
import type { PanelType } from "@/types/dashboard";
import { cn } from "@/lib/utils";
import {
  Plus,
  Trash2,
  Play,
  Bookmark,
  Search,
  Pencil,
  LayoutGrid,
  Compass,
} from "lucide-react";

function formatUpdatedLabel(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return "";
  return formatDistanceToNow(parsed, { addSuffix: true });
}

function viewModeToPanelType(viewMode?: ExploreViewMode): PanelType {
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
  const queries = useSavedQueriesStore((state) => state.queries);
  const deleteQuery = useSavedQueriesStore((state) => state.deleteQuery);
  const getActiveDashboard = useDashboardStore(
    (state) => state.getActiveDashboard
  );
  const addPanelToActiveDashboard = useDashboardStore(
    (state) => state.addPanelToActiveDashboard
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingQuery, setEditingQuery] = useState<SavedQuery | null>(null);
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const item of queries) {
      for (const tag of item.tags) {
        tagSet.add(tag);
      }
    }
    return Array.from(tagSet).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" })
    );
  }, [queries]);

  const activeTag =
    selectedTag && allTags.includes(selectedTag) ? selectedTag : null;

  const filteredQueries = useMemo(() => {
    const term = searchFilter.trim().toLowerCase();
    return queries.filter((item) => {
      if (activeTag && !item.tags.includes(activeTag)) {
        return false;
      }
      if (!term) return true;
      return (
        item.name.toLowerCase().includes(term) ||
        item.description.toLowerCase().includes(term) ||
        item.query.toLowerCase().includes(term) ||
        item.tags.some((tag) => tag.toLowerCase().includes(term))
      );
    });
  }, [queries, searchFilter, activeTag]);

  const openCreateDialog = () => {
    setEditingQuery(null);
    setDialogOpen(true);
  };

  const openEditDialog = (item: SavedQuery) => {
    setEditingQuery(item);
    setDialogOpen(true);
  };

  const handleDialogOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setEditingQuery(null);
    }
  };

  const handleDelete = (item: SavedQuery) => {
    deleteQuery(item.id);
    toast.success(`Deleted saved query "${item.name}"`);
  };

  const handleAddToDashboard = (item: SavedQuery) => {
    const activeDashboard = getActiveDashboard();
    if (!activeDashboard) {
      toast.error("No active dashboard available");
      return;
    }
    addPanelToActiveDashboard({
      title: item.name,
      description: item.description || undefined,
      type: viewModeToPanelType(item.viewMode),
      query: item.query,
      position: { x: 0, y: 0, w: 6, h: 4 },
    });
    toast.success(`Added "${item.name}" to ${activeDashboard.title}`);
  };

  return (
    <div className="space-y-6">
      {/* -- Header -------------------------------------------------------- */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Saved Queries</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Standalone LQL query library decoupled from dashboards
          </p>
        </div>
        <Button
          type="button"
          onClick={openCreateDialog}
          className="inline-flex items-center gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
        >
          <Plus className="h-4 w-4" />
          Save Query
        </Button>
      </div>

      {/* -- Search & Tag Filters ------------------------------------------ */}
      {queries.length > 0 && (
        <div className="space-y-3">
          <FormField label="Filter saved queries" srOnly className="relative">
            {({ id }) => (
              <>
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  id={id}
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filter saved queries..."
                  className="h-9 text-sm bg-card pl-9"
                />
              </>
            )}
          </FormField>

          {allTags.length > 0 && (
            <div
              role="group"
              aria-label="Filter by tag"
              className="flex items-center gap-2 flex-wrap"
            >
              <button
                type="button"
                aria-pressed={activeTag === null}
                onClick={() => setSelectedTag(null)}
                className={cn(
                  "px-3 py-1 rounded-full text-xs font-medium border transition-colors",
                  activeTag === null
                    ? "bg-primary/15 text-primary border-primary/40"
                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:border-border/80"
                )}
              >
                All
              </button>
              {allTags.map((tag) => {
                const isSelected = activeTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedTag(isSelected ? null : tag)}
                    className={cn(
                      "px-3 py-1 rounded-full text-xs font-medium border transition-colors",
                      isSelected
                        ? "bg-primary/15 text-primary border-primary/40"
                        : "bg-card text-muted-foreground border-border hover:text-foreground hover:border-border/80"
                    )}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          )}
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
            <p className="text-xs text-muted-foreground max-w-sm mb-5">
              Save frequently-used LQL queries from the Explore page or create
              one here. Your queries are stored locally in your browser.
            </p>
            <div className="flex items-center gap-2.5">
              <Link
                to="/explore"
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                  className: "gap-1.5",
                })}
              >
                <Compass className="h-3.5 w-3.5" />
                Open Explore
              </Link>
              <Button
                type="button"
                size="sm"
                onClick={openCreateDialog}
                className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Query
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : filteredQueries.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center px-4">
            <Search className="h-8 w-8 text-muted-foreground/30 mb-3" />
            <p className="text-sm font-medium text-foreground mb-1">
              No matching queries
            </p>
            <p className="text-xs text-muted-foreground mb-4">
              Try adjusting your search or tag filter
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchFilter("");
                setSelectedTag(null);
              }}
            >
              Clear filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredQueries.map((item) => {
            const updatedLabel = formatUpdatedLabel(item.updatedAt);
            return (
              <Card
                key={item.id}
                className="bg-card border-border hover:border-border/70 transition-colors"
              >
                <CardContent className="px-5 py-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    {/* Content */}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-sm font-semibold text-foreground">
                          {item.name}
                        </h2>
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded text-[11px] font-medium bg-muted/50 text-muted-foreground border border-border"
                          >
                            {tag}
                          </span>
                        ))}
                        {updatedLabel && (
                          <span className="text-xs text-muted-foreground">
                            · Updated {updatedLabel}
                          </span>
                        )}
                      </div>

                      {item.description && (
                        <p className="text-xs text-muted-foreground">
                          {item.description}
                        </p>
                      )}

                      <code className="block font-mono text-xs text-primary/90 bg-background/60 border border-border/70 rounded px-3 py-1.5 truncate">
                        {item.query}
                      </code>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        to={`/explore?q=${encodeURIComponent(item.query)}`}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                          className:
                            "h-8 text-xs gap-1.5 border-primary/40 bg-primary/10 text-primary hover:bg-primary/20",
                        })}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Run
                      </Link>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
                        onClick={() => handleAddToDashboard(item)}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        Add to Dashboard
                      </Button>
                      <IconButton
                        label={`Edit ${item.name}`}
                        variant="ghost"
                        size="sm"
                        title="Edit query"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                        onClick={() => openEditDialog(item)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton
                        label={`Delete ${item.name}`}
                        variant="ghost"
                        size="sm"
                        title="Delete query"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={() => handleDelete(item)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SaveQueryDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        editingQuery={editingQuery}
      />
    </div>
  );
}
