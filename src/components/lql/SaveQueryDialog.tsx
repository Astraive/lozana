import { useState, type FormEvent } from "react";
import { Bookmark } from "lucide-react";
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

export interface SaveQueryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "create" | "edit";
  initialTitle?: string;
  initialQuery?: string;
  onSave: (title: string, query: string) => void;
}

interface SaveQueryFormProps {
  mode: "create" | "edit";
  initialTitle: string;
  initialQuery: string;
  onCancel: () => void;
  onSave: (title: string, query: string) => void;
}

function SaveQueryForm({
  mode,
  initialTitle,
  initialQuery,
  onCancel,
  onSave,
}: SaveQueryFormProps) {
  const [title, setTitle] = useState(initialTitle);
  const [query, setQuery] = useState(initialQuery);

  const trimmedTitle = title.trim();
  const trimmedQuery = query.trim();
  const canSubmit = Boolean(trimmedTitle && trimmedQuery);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    onSave(trimmedTitle, trimmedQuery);
  };

  const isEdit = mode === "edit";

  return (
    <form onSubmit={handleSubmit} className="space-y-4 pt-2">
      <div className="space-y-2">
        <label
          htmlFor="saved-query-title"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          Query Name
        </label>
        <Input
          id="saved-query-title"
          placeholder="Checkout 5xx Errors by Service"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="focus-visible:ring-primary/30"
          autoFocus
        />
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
          className="w-full h-28 bg-background border-border font-mono text-sm resize-none focus-visible:ring-primary/30"
          placeholder='from events | where level = "error" | limit 10'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <DialogFooter className="gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!canSubmit}
          className="bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
        >
          {isEdit ? "Save Changes" : "Save Query"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SaveQueryDialog({
  open,
  onOpenChange,
  mode = "create",
  initialTitle = "",
  initialQuery = "",
  onSave,
}: SaveQueryDialogProps) {
  const isEdit = mode === "edit";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bookmark className="h-4 w-4 text-primary" />
            {isEdit ? "Edit Saved Query" : "Save Query"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update this personal saved LQL query. Dashboards are not affected."
              : "Save this LQL query locally for quick reuse. Dashboards are not affected."}
          </DialogDescription>
        </DialogHeader>

        {open && (
          <SaveQueryForm
            key={`${mode}:${initialTitle}:${initialQuery}`}
            mode={mode}
            initialTitle={initialTitle}
            initialQuery={initialQuery}
            onCancel={() => onOpenChange(false)}
            onSave={(title, query) => {
              onSave(title, query);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
