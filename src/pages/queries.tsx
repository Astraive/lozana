import { useState } from "react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { FormField } from "@/components/ui/form-field";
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
  Pencil,
  Compass,
} from "lucide-react";

function formatUpdatedAt(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return "Updated recently";
  return `Updated ${formatDistanceToNow(date, { addSuffix: true })}`;
}

/* -- Page ------------------------------------------------------------------ */

export default function QueriesPage() {
  const { savedQueries, saveQuery, updateSavedQuery, deleteSavedQuery } =
    useQueryStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingQuery, setEditingQuery] = useState<SavedQuery | null>(null);
  const [searchFilter, setSearchFilter] = useState("");

  const filteredQueries = savedQueries.filter((item) => {
    if (!searchFilter.trim()) return true;
    const term = searchFilter.trim().toLowerCase();
    return (
      item.title.toLowerCase().includes(term) ||
      item.query.toLowerCase().includes(term)
    );
  });

  const handleCreate = (title: string, query: string) => {
    const saved = saveQuery({ title, query });
    if (saved) {
      toast.success(`Saved query "${saved.title}"`);
    }
  };

  const handleUpdate = (title: string, query: string) => {
    if (!editingQuery) return;
    const updated = updateSavedQuery(editingQuery.id, { title, query });
    if (updated) {
      toast.success(`Updated query "${title}"`);
    }
    setEditingQuery(null);
  };

  const handleDelete = (item: SavedQuery) => {
    deleteSavedQuery(item.id);
    toast.success(`Deleted query "${item.title}"`);
  };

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
          onClick={() => setCreateOpen(true)}
          className="shrink-0 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
        >
          <Plus className="h-4 w-4" />
          Save Query
        </Button>
      </div>

      {/* -- Search -------------------------------------------------------- */}
      {savedQueries.length > 0 && (
        <FormField label="Filter saved queries" srOnly className="relative">
          {({ id }) => (
            <>
              <Search
                className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id={id}
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter saved queries..."
                className="h-10 text-sm bg-card border-border pl-9 focus-visible:ring-primary/30"
              />
            </>
          )}
        </FormField>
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
                size="sm"
                onClick={() => setCreateOpen(true)}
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
        <div className="space-y-3">
          {filteredQueries.map((item, i) => (
            <Card
              key={item.id}
              className={cn(
                "bg-card border-border hover:border-border/80 transition-colors group",
              )}
            >
              <CardContent className="px-4 py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    {/* Index */}
                    <div className="h-8 w-8 rounded-md bg-muted/60 border border-border flex items-center justify-center shrink-0">
                      <span className="text-xs font-mono font-semibold text-muted-foreground">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <Bookmark className="h-3.5 w-3.5 text-primary shrink-0" />
                          <h2 className="text-sm font-semibold text-foreground truncate">
                            {item.title}
                          </h2>
                        </div>
                        <span className="text-xs text-muted-foreground shrink-0">
                          {formatUpdatedAt(item.updatedAt)}
                        </span>
                      </div>
                      <code className="text-xs font-mono text-muted-foreground block truncate mt-1">
                        {item.query}
                      </code>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Link
                      to={`/explore?q=${encodeURIComponent(item.query)}`}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className:
                          "h-8 text-xs border-primary/40 text-primary hover:bg-primary/10 gap-1.5",
                      })}
                    >
                      <Play className="h-3 w-3" />
                      Run
                    </Link>
                    <IconButton
                      label={`Edit ${item.title}`}
                      variant="ghost"
                      size="icon"
                      title="Edit query"
                      className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      onClick={() => setEditingQuery(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton
                      label={`Delete ${item.title}`}
                      variant="ghost"
                      size="icon"
                      title="Delete query"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      onClick={() => handleDelete(item)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* -- Create / Edit Dialogs ----------------------------------------- */}
      <SaveQueryDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        mode="create"
        onSave={handleCreate}
      />

      <SaveQueryDialog
        open={editingQuery !== null}
        onOpenChange={(open) => {
          if (!open) setEditingQuery(null);
        }}
        mode="edit"
        initialTitle={editingQuery?.title ?? ""}
        initialQuery={editingQuery?.query ?? ""}
        onSave={handleUpdate}
      />
    </div>
  );
}
