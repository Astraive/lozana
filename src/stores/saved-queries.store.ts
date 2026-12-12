import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ExploreViewMode = "table" | "timeseries" | "bar" | "pie" | "json";

export interface SavedQuery {
  id: string;
  title: string;
  query: string;
  description?: string;
  viewMode: ExploreViewMode;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSavedQueryInput {
  title: string;
  query: string;
  description?: string;
  viewMode?: ExploreViewMode;
}

export type UpdateSavedQueryInput = Partial<
  Pick<SavedQuery, "title" | "query" | "description" | "viewMode">
>;

interface SavedQueriesStoreState {
  queries: SavedQuery[];

  addSavedQuery: (input: CreateSavedQueryInput) => string;
  updateSavedQuery: (id: string, updates: UpdateSavedQueryInput) => void;
  deleteSavedQuery: (id: string) => void;
}

export const useSavedQueriesStore = create<SavedQueriesStoreState>()(
  persist(
    (set) => ({
      queries: [],

      addSavedQuery: (input) => {
        const now = new Date().toISOString();
        const id = "sq-" + Math.random().toString(36).substring(2, 9);
        const item: SavedQuery = {
          id,
          title: input.title.trim(),
          query: input.query.trim(),
          description: input.description?.trim() || undefined,
          viewMode: input.viewMode ?? "table",
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          queries: [item, ...s.queries],
        }));
        return id;
      },

      updateSavedQuery: (id, updates) => {
        const now = new Date().toISOString();
        set((s) => ({
          queries: s.queries.map((q) => {
            if (q.id !== id) return q;
            return {
              ...q,
              title: updates.title !== undefined ? updates.title.trim() : q.title,
              query: updates.query !== undefined ? updates.query.trim() : q.query,
              description:
                updates.description !== undefined
                  ? updates.description.trim() || undefined
                  : q.description,
              viewMode: updates.viewMode !== undefined ? updates.viewMode : q.viewMode,
              updatedAt: now,
            };
          }),
        }));
      },

      deleteSavedQuery: (id) => {
        set((s) => ({
          queries: s.queries.filter((q) => q.id !== id),
        }));
      },
    }),
    {
      name: "loza-saved-queries-store",
      partialize: (state) => ({
        queries: state.queries,
      }),
    }
  )
);
