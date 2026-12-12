import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveQueryDialog } from "@/components/lql/SaveQueryDialog";
import { useQueryStore, type SavedQuery } from "@/stores/query.store";
import { cn } from "@/lib/utils";
import {
  Plus,
  Trash2,
  Play,
  Bookmark,
  Search,
  BookmarkCheck,
  Pencil,
  Compass,
} from "lucide-react";
import { toast } from "sonner";

/* -- Page ------------------------------------------------------------------ */

export default function QueriesPage() {
  const {
    savedQueries,
    addSavedQuery,
    updateSavedQuery,
    deleteSavedQuery,
  } = useQueryStore();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingQuery, setEditingQuery] = useState<SavedQuery | null>(null);
  const [searchFilter, setSearchFilter] = useState("");

  const handleOpenCreate = () => {
    setEditingQuery(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = (saved: SavedQuery) => {
    setEditingQuery(saved);
    setDialogOpen(true);
  };

  const handleDialogOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setEditingQuery(null);
    }
  };

  const handleSave = (values: { name: string; query: string; description?: string }) => {
    if (editingQuery) {
      updateSavedQuery(editingQuery.id, values);
      toast.success(`Updated saved query "${values.name}"`);
    } else {
      addSavedQuery(values);
      toast.success(`Saved query "${values.name}"`);
    }
  };

  const handleDelete = (saved: SavedQuery) => {
    deleteSavedQuery(saved.id);
    toast.success(`Deleted saved query "${saved.name}"`);
  };

  const filteredQueries = savedQueries.filter((item) => {
    if (!searchFilter.trim()) return true;
    const term = searchFilter.trim().toLowerCase();
    return (
      item.name.toLowerCase().includes(term) ||
      item.query.toLowerCase().includes(term) ||
      (item.description?.toLowerCase().includes(term) ?? false)
    );
  });

  return (
    <div className="space-y-6">
      {/* -- Header -------------------------------------------------------- */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Saved Queries</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Personal LQL queries saved locally from Explore or Queries — independent of dashboards
          </p>
        </div>
        <Button
          type="button"
          onClick={handleOpenCreate}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          <Plus className="h-4 w-4" />
          Save Query
        </Button>
      </div>

      {/* -- Search -------------------------------------------------------- */}
      {savedQueries.length > 0 && (
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Filter saved queries..."
            aria-label="Filter saved queries"
            className="h-9 text-sm bg-card border-border pl-9 focus-visible:ring-primary/30"
          />
        </div>
      )}

      {/* -- Queries ------------------------------------------------------- */}
      {savedQueries.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="flex flex-col items-center justify-center py-20 text-center px-4">
            <div className="h-16 w-16 rounded-full bg-muted/30 flex items-center justify-center mb-4">
              <Bookmark className="h-7 w-7 text-muted-foreground/40" />
            </div>
            <p className="text-sm font-medium text-foreground mb-1">
              No saved queries yet
            </p>
            <p className="text-xs text-muted-foreground max-w-md mb-6">
              Save frequently-used LQL queries from Explore or create one here.
              Saved queries are stored locally in your browser and stay completely
              independent from your dashboards.
            </p>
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
                "bg-card border-border hover:border-border/80 transition-colors group",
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
                        {saved.name}
                      </span>
                    </div>
                    {saved.description && (
                      <p className="text-xs text-muted-foreground/80 truncate pl-5 mb-0.5">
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
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit ${saved.name}`}
                      title="Edit query"
                      className="h-7 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => handleOpenEdit(saved)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Link
                      to={`/explore?q=${encodeURIComponent(saved.query)}`}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className:
                          "h-7 text-xs border-primary/40 text-primary hover:bg-primary/10 gap-1.5",
                      })}
                    >
                      <Play className="h-3 w-3" />
                      Run
                    </Link>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${saved.name}`}
                      title="Delete query"
                      className="h-7 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      onClick={() => handleDelete(saved)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* -- Shared Save / Edit Query Dialog ------------------------------- */}
      <SaveQueryDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        mode={editingQuery ? "edit" : "create"}
        initialName={editingQuery?.name ?? ""}
        initialDescription={editingQuery?.description ?? ""}
        initialQuery={editingQuery?.query ?? ""}
        onSave={handleSave}
      />
    </div>
  );
}
