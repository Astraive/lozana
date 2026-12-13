import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface SavedQuery {
  id: string;
  name: string;
  description: string;
  query: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SavedQueryInput {
  name: string;
  description?: string;
  query: string;
  tags?: string[];
}

export type SavedQueryUpdate = Partial<SavedQueryInput>;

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

interface SavedQueriesStoreState {
  queries: SavedQuery[];

  addQuery: (input: SavedQueryInput) => SavedQuery;
  updateQuery: (id: string, updates: SavedQueryUpdate) => void;
  deleteQuery: (id: string) => void;
  getQueryById: (id: string) => SavedQuery | undefined;
}

export const useSavedQueriesStore = create<SavedQueriesStoreState>()(
  persist(
    (set, get) => ({
      queries: [],

      addQuery: (input) => {
        const now = new Date().toISOString();
        const entry: SavedQuery = {
          id: "sq-" + Math.random().toString(36).substring(2, 9),
          name: input.name.trim(),
          description: (input.description ?? "").trim(),
          query: input.query.trim(),
          tags: normalizeTags(input.tags),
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
            return {
              ...item,
              name: updates.name !== undefined ? updates.name.trim() : item.name,
              description:
                updates.description !== undefined
                  ? updates.description.trim()
                  : item.description,
              query: updates.query !== undefined ? updates.query.trim() : item.query,
              tags:
                updates.tags !== undefined ? normalizeTags(updates.tags) : item.tags,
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
    }),
    {
      name: "loza-saved-queries",
      partialize: (state) => ({
        queries: state.queries,
      }),
    }
  )
);
