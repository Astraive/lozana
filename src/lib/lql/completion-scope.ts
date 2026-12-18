import type * as MonacoType from "monaco-editor";

export type LqlCustomAttributesAccessor = () => string[];

const modelAccessors = new WeakMap<
  MonacoType.editor.ITextModel,
  { read: LqlCustomAttributesAccessor }
>();

/**
 * Registers a custom-attribute accessor strictly scoped to a single Monaco text model.
 * Automatically disposes when the model is disposed or when the returned disposable is called.
 */
export function registerModelCustomAttributes(
  model: MonacoType.editor.ITextModel,
  accessor: LqlCustomAttributesAccessor
): { dispose: () => void } {
  const owner = { read: accessor };
  modelAccessors.set(model, owner);

  let disposed = false;
  let modelDisposeDisposable: { dispose: () => void } | null = null;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (modelAccessors.get(model) === owner) {
      modelAccessors.delete(model);
    }
    modelDisposeDisposable?.dispose();
    modelDisposeDisposable = null;
  };

  if (typeof model.onWillDispose === "function") {
    modelDisposeDisposable = model.onWillDispose(() => {
      dispose();
    });
  }

  return { dispose };
}

/**
 * Returns the custom attributes registered for `model`, or `null` if no
 * model-scoped accessor is currently attached.
 */
export function getModelCustomAttributes(
  model: MonacoType.editor.ITextModel | null | undefined
): string[] | null {
  if (!model) return null;
  return modelAccessors.get(model)?.read() ?? null;
}

export interface AttachLqlCustomAttributesHooks {
  onModelSync?: (model: MonacoType.editor.ITextModel | null) => void;
  onDispose?: () => void;
}

/**
 * Attaches a custom-attribute accessor to a Monaco editor instance, isolating
 * schema suggestions to the editor's active model and disposing registrations
 * whenever the model swaps, the editor disposes, or the caller disposes the handle.
 */
export function attachLqlCustomAttributes(
  editor: MonacoType.editor.IStandaloneCodeEditor,
  accessor: LqlCustomAttributesAccessor,
  hooks?: AttachLqlCustomAttributesHooks
): { dispose: () => void } {
  let disposed = false;
  let currentModelRegistration: { dispose: () => void } | null = null;

  const syncModel = () => {
    currentModelRegistration?.dispose();
    currentModelRegistration = null;
    if (disposed || typeof editor?.getModel !== "function") return;
    const model = editor.getModel();
    if (model) {
      currentModelRegistration = registerModelCustomAttributes(model, accessor);
    }
    hooks?.onModelSync?.(model);
  };

  syncModel();

  const modelChangeDisposable =
    typeof editor?.onDidChangeModel === "function"
      ? editor.onDidChangeModel(() => {
          syncModel();
        })
      : null;

  let editorDisposeDisposable: { dispose: () => void } | null = null;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    currentModelRegistration?.dispose();
    currentModelRegistration = null;
    modelChangeDisposable?.dispose();
    editorDisposeDisposable?.dispose();
    editorDisposeDisposable = null;
    hooks?.onDispose?.();
  };

  if (typeof editor?.onDidDispose === "function") {
    editorDisposeDisposable = editor.onDidDispose(() => {
      dispose();
    });
  }

  return { dispose };
}
