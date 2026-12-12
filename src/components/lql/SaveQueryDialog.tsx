import { useState, type FormEvent } from "react";
import { Bookmark } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LqlEditor } from "@/components/lql/LqlEditor";

export interface SaveQueryValues {
  name: string;
  query: string;
  description?: string;
}

export interface SaveQueryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "create" | "edit";
  initialName?: string;
  initialQuery?: string;
  initialDescription?: string;
  onSave: (values: SaveQueryValues) => void;
}

function SaveQueryDialogForm({
  mode = "create",
  initialName = "",
  initialQuery = "",
  initialDescription = "",
  onOpenChange,
  onSave,
}: Omit<SaveQueryDialogProps, "open">) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [query, setQuery] = useState(initialQuery);

  const isEdit = mode === "edit";
  const canSubmit = Boolean(name.trim() && query.trim());

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;

    const trimmedDescription = description.trim();
    onSave({
      name: name.trim(),
      query: query.trim(),
      description: trimmedDescription || undefined,
    });
    onOpenChange(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 pt-3">
      <div className="space-y-1.5">
        <label
          htmlFor="save-query-name"
          className="block text-xs font-medium text-foreground/90"
        >
          Query Name
        </label>
        <Input
          id="save-query-name"
          placeholder="High-Severity Service Errors"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="bg-background border-border text-sm focus-visible:ring-primary/30"
          autoFocus
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="save-query-description"
          className="block text-xs font-medium text-foreground/90"
        >
          Description{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Input
          id="save-query-description"
          placeholder="Error and fatal events grouped by service"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="bg-background border-border text-sm focus-visible:ring-primary/30"
        />
      </div>

      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-foreground/90">
          LQL Query
        </label>
        <div className="h-40 rounded-lg border border-border bg-background overflow-hidden focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/30">
          <LqlEditor
            height="100%"
            className="h-full w-full"
            value={query}
            onChange={setQuery}
            options={{
              fontSize: 12.5,
              lineNumbersMinChars: 3,
              padding: { top: 8, bottom: 8 },
            }}
          />
        </div>
      </div>

      <div className="flex items-center gap-3 pt-2">
        <Button
          type="submit"
          disabled={!canSubmit}
          className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
        >
          {isEdit ? "Save Changes" : "Save Query"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => onOpenChange(false)}
          className="text-muted-foreground hover:text-foreground"
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function SaveQueryDialog({
  open,
  onOpenChange,
  mode = "create",
  initialName = "",
  initialQuery = "",
  initialDescription = "",
  onSave,
}: SaveQueryDialogProps) {
  const isEdit = mode === "edit";
  const formKey = `${mode}:${initialName}:${initialDescription}:${initialQuery}:${open ? "open" : "closed"}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border sm:max-w-[560px] p-0 gap-0">
        <DialogHeader className="px-5 py-4 border-b border-border/80">
          <DialogTitle className="flex items-center gap-2.5 text-base font-semibold normal-case tracking-normal">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary/15 border border-primary/30 text-primary">
              <Bookmark className="h-4 w-4" />
            </span>
            {isEdit ? "Edit Saved Query" : "Save Query"}
          </DialogTitle>
        </DialogHeader>

        <div className="px-5 pb-5">
          {open && (
            <SaveQueryDialogForm
              key={formKey}
              mode={mode}
              initialName={initialName}
              initialQuery={initialQuery}
              initialDescription={initialDescription}
              onOpenChange={onOpenChange}
              onSave={onSave}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
