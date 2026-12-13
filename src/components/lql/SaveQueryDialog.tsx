import { useState, type FormEvent } from "react";
import { Bookmark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  parseTagsInput,
  useSavedQueriesStore,
  type ExploreViewMode,
  type SavedQuery,
} from "@/stores/saved-queries.store";

interface SaveQueryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialQuery?: string;
  initialViewMode?: ExploreViewMode;
  editingQuery?: SavedQuery | null;
  onSaved?: (saved: SavedQuery) => void;
}

interface SaveQueryFormProps {
  initialQuery?: string;
  initialViewMode?: ExploreViewMode;
  editingQuery?: SavedQuery | null;
  onClose: () => void;
  onSaved?: (saved: SavedQuery) => void;
}

function SaveQueryForm({
  initialQuery = "",
  initialViewMode = "table",
  editingQuery,
  onClose,
  onSaved,
}: SaveQueryFormProps) {
  const addQuery = useSavedQueriesStore((state) => state.addQuery);
  const updateQuery = useSavedQueriesStore((state) => state.updateQuery);
  const getQueryById = useSavedQueriesStore((state) => state.getQueryById);

  const [name, setName] = useState(editingQuery?.name ?? "");
  const [description, setDescription] = useState(editingQuery?.description ?? "");
  const [tagsInput, setTagsInput] = useState(
    editingQuery?.tags.join(", ") ?? ""
  );
  const [query, setQuery] = useState(editingQuery?.query ?? initialQuery);

  const isEditing = Boolean(editingQuery);
  const isValid = Boolean(name.trim() && query.trim());

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedQuery = query.trim();
    if (!trimmedName || !trimmedQuery) return;

    const tags = parseTagsInput(tagsInput);

    if (editingQuery) {
      updateQuery(editingQuery.id, {
        name: trimmedName,
        description: description.trim(),
        query: trimmedQuery,
        tags,
      });
      const updated = getQueryById(editingQuery.id);
      toast.success(`Updated saved query "${trimmedName}"`);
      if (updated) onSaved?.(updated);
    } else {
      const created = addQuery({
        name: trimmedName,
        description: description.trim(),
        query: trimmedQuery,
        tags,
        viewMode: initialViewMode,
      });
      toast.success(`Saved query "${trimmedName}"`);
      onSaved?.(created);
    }

    onClose();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 pt-2">
      <div className="space-y-1.5">
        <label
          htmlFor="saved-query-name"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          Query Name
        </label>
        <Input
          id="saved-query-name"
          placeholder="Production Error Spike"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          required
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="saved-query-description"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          Description{" "}
          <span className="normal-case text-muted-foreground/60">(optional)</span>
        </label>
        <Input
          id="saved-query-description"
          placeholder="Error and fatal events grouped by service"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="saved-query-tags"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          Tags{" "}
          <span className="normal-case text-muted-foreground/60">
            (comma-separated, optional)
          </span>
        </label>
        <Input
          id="saved-query-tags"
          placeholder="errors, prod, http"
          value={tagsInput}
          onChange={(e) => setTagsInput(e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="saved-query-lql"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          LQL Query
        </label>
        <Textarea
          id="saved-query-lql"
          className="w-full h-24 bg-background font-mono text-sm resize-none"
          placeholder='from events | where level = "error" | limit 10'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          required
        />
      </div>

      <DialogFooter className="gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!isValid}
          className="bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
        >
          {isEditing ? "Save Changes" : "Save Query"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SaveQueryDialog({
  open,
  onOpenChange,
  initialQuery = "",
  initialViewMode = "table",
  editingQuery = null,
  onSaved,
}: SaveQueryDialogProps) {
  const isEditing = Boolean(editingQuery);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bookmark className="h-4 w-4 text-primary" />
            {isEditing ? "Edit Saved Query" : "Save Query"}
          </DialogTitle>
          <DialogDescription>
            {isEditing
              ? "Update this saved query in your local library without modifying dashboards."
              : "Save this LQL query to your standalone library. Your dashboards will not be modified."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SaveQueryForm
            key={`${editingQuery?.id ?? "new"}:${initialQuery}:${initialViewMode}`}
            initialQuery={initialQuery}
            initialViewMode={initialViewMode}
            editingQuery={editingQuery}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
