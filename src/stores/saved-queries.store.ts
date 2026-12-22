import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ExploreViewMode = "table" | "timeseries" | "bar" | "pie" | "json";

export interface SavedQuery {
  id: string;
  name: string;
  title: string;
  description: string;
  query: string;
  tags: string[];
  viewMode: ExploreViewMode;
  createdAt: string;
  updatedAt: string;
}

export interface SavedQueryInput {
  name: string;
  description?: string;
  query: string;
  tags?: string[];
  viewMode?: ExploreViewMode;
}

export type SavedQueryUpdate = Partial<SavedQueryInput>;

export interface CreateSavedQueryInput {
  title: string;
  query: string;
  description?: string;
  tags?: string[];
  viewMode?: ExploreViewMode;
}

export type UpdateSavedQueryInput = Partial<
  Pick<SavedQuery, "title" | "query" | "description" | "tags" | "viewMode">
>;

export function normalizeTags(tags?: string[]): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);
  }
  return normalized;
}

export function parseTagsInput(raw: string): string[] {
  return normalizeTags(raw.split(","));
}

function normalizePersistedQuery(raw: Partial<SavedQuery>): SavedQuery {
  const resolvedName = (raw.name ?? raw.title ?? "").trim();
  const now = new Date().toISOString();
  return {
    id: raw.id ?? "sq-" + Math.random().toString(36).substring(2, 9),
    name: resolvedName,
    title: resolvedName,
    description: (raw.description ?? "").trim(),
    query: (raw.query ?? "").trim(),
    tags: Array.isArray(raw.tags) ? normalizeTags(raw.tags) : [],
    viewMode: raw.viewMode ?? "table",
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? now,
  };
}

interface SavedQueriesStoreState {
  queries: SavedQuery[];

  addQuery: (input: SavedQueryInput) => SavedQuery;
  updateQuery: (id: string, updates: SavedQueryUpdate) => void;
  deleteQuery: (id: string) => void;
  getQueryById: (id: string) => SavedQuery | undefined;

  addSavedQuery: (input: CreateSavedQueryInput) => string;
  updateSavedQuery: (id: string, updates: UpdateSavedQueryInput) => void;
  deleteSavedQuery: (id: string) => void;
}

export const useSavedQueriesStore = create<SavedQueriesStoreState>()(
  persist(
    (set, get) => ({
      queries: [],

      addQuery: (input) => {
        const now = new Date().toISOString();
        const trimmedName = input.name.trim();
        const entry: SavedQuery = {
          id: "sq-" + Math.random().toString(36).substring(2, 9),
          name: trimmedName,
          title: trimmedName,
          description: (input.description ?? "").trim(),
          query: input.query.trim(),
          tags: normalizeTags(input.tags),
          viewMode: input.viewMode ?? "table",
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          queries: [entry, ...state.queries],
        }));
        return entry;
      },

      updateQuery: (id, updates) => {
        const now = new Date().toISOString();
        set((state) => ({
          queries: state.queries.map((item) => {
            if (item.id !== id) return item;
            const nextName =
              updates.name !== undefined ? updates.name.trim() : item.name;
            return {
              ...item,
              name: nextName,
              title: nextName,
              description:
                updates.description !== undefined
                  ? updates.description.trim()
                  : item.description,
              query:
                updates.query !== undefined ? updates.query.trim() : item.query,
              tags:
                updates.tags !== undefined
                  ? normalizeTags(updates.tags)
                  : item.tags,
              viewMode:
                updates.viewMode !== undefined ? updates.viewMode : item.viewMode,
              updatedAt: now,
            };
          }),
        }));
      },

      deleteQuery: (id) => {
        set((state) => ({
          queries: state.queries.filter((item) => item.id !== id),
        }));
      },

      getQueryById: (id) => {
        return get().queries.find((item) => item.id === id);
      },

      addSavedQuery: (input) => {
        const created = get().addQuery({
          name: input.title,
          query: input.query,
          description: input.description,
          tags: input.tags,
          viewMode: input.viewMode,
        });
        return created.id;
      },

      updateSavedQuery: (id, updates) => {
        get().updateQuery(id, {
          name: updates.title,
          query: updates.query,
          description: updates.description,
          tags: updates.tags,
          viewMode: updates.viewMode,
        });
      },

      deleteSavedQuery: (id) => {
        get().deleteQuery(id);
      },
    }),
    {
      name: "loza-saved-queries",
      partialize: (state) => ({
        queries: state.queries,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<SavedQueriesStoreState>;
        return {
          ...currentState,
          queries: Array.isArray(persisted.queries)
            ? persisted.queries.map((q) => normalizePersistedQuery(q))
            : currentState.queries,
        };
      },
    }
  )
);
