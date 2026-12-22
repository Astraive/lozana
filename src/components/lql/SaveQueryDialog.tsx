import { useCallback, useState, type FormEvent } from "react";
import type * as MonacoType from "monaco-editor";
import { Bookmark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LqlEditor } from "@/components/lql/LqlEditor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppStore } from "@/stores/app.store";
import { useQueryStore } from "@/stores/query.store";
import {
  parseTagsInput,
  useSavedQueriesStore,
  type ExploreViewMode,
  type SavedQuery,
} from "@/stores/saved-queries.store";

const EMPTY_CUSTOM_ATTRIBUTES: readonly string[] = [];

const SAVE_QUERY_EDITOR_OPTIONS: MonacoType.editor.IStandaloneEditorConstructionOptions = {
  ariaLabel: "LQL Query",
  fontSize: 12.5,
  lineNumbersMinChars: 3,
  padding: { top: 8, bottom: 8 },
};

interface SaveQueryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialQuery?: string;
  initialViewMode?: ExploreViewMode;
  editingQuery?: SavedQuery | null;
  customAttributes?: readonly string[];
  onSaved?: (saved: SavedQuery) => void;
}

interface SaveQueryFormProps {
  initialQuery?: string;
  initialViewMode?: ExploreViewMode;
  editingQuery?: SavedQuery | null;
  customAttributes?: readonly string[];
  onClose: () => void;
  onSaved?: (saved: SavedQuery) => void;
}

function SaveQueryForm({
  initialQuery = "",
  initialViewMode = "table",
  editingQuery,
  customAttributes,
  onClose,
  onSaved,
}: SaveQueryFormProps) {
  const addQuery = useSavedQueriesStore((state) => state.addQuery);
  const updateQuery = useSavedQueriesStore((state) => state.updateQuery);
  const getQueryById = useSavedQueriesStore((state) => state.getQueryById);
  const rawQueryScopeRevision = useAppStore((state) => state.queryScopeRevision);
  const queryScopeRevision =
    typeof rawQueryScopeRevision === "number" ? rawQueryScopeRevision : 0;
  const storeAttributes = useQueryStore((state) =>
    state.discoveredAttributesRevision === queryScopeRevision
      ? state.discoveredAttributes
      : EMPTY_CUSTOM_ATTRIBUTES
  );
  const activeCustomAttributes = customAttributes ?? storeAttributes;
  const getCustomAttributes = useCallback(() => {
    const currentRevision =
      typeof useAppStore.getState === "function"
        ? useAppStore.getState().queryScopeRevision
        : queryScopeRevision;
    if (currentRevision !== queryScopeRevision) {
      return [];
    }
    return [...activeCustomAttributes];
  }, [activeCustomAttributes, queryScopeRevision]);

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
        <span
          id="saved-query-lql-label"
          className="block text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          LQL Query
        </span>
        <div
          id="saved-query-lql"
          className="h-40 rounded-lg border border-border bg-background overflow-hidden focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/30"
        >
          <LqlEditor
            height="100%"
            ariaLabel="LQL Query"
            value={query}
            onChange={setQuery}
            customAttributes={activeCustomAttributes}
            getCustomAttributes={getCustomAttributes}
            options={SAVE_QUERY_EDITOR_OPTIONS}
          />
        </div>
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
  customAttributes,
  onSaved,
}: SaveQueryDialogProps) {
  const isEditing = Boolean(editingQuery);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary/15 border border-primary/30 text-primary">
              <Bookmark className="h-4 w-4" />
            </span>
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
            customAttributes={customAttributes}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
