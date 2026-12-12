import { create } from "zustand";
import type { HistorySummary } from "../../../common/schemas";

type HistoryState = {
  entries: HistorySummary[];
  query: string;
  error: string | null;
  setQuery: (query: string) => void;
  load: () => Promise<void>;
  clear: () => Promise<void>;
};

export const useHistoryStore = create<HistoryState>()((set, get) => ({
  entries: [],
  query: "",
  error: null,
  setQuery: (query) => {
    set({ query });
    void get().load();
  },
  load: async () => {
    try {
      const q = get().query.trim();
      const entries = await window.api.history.list(q ? { query: q } : undefined);
      set({ entries, error: null });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },
  clear: async () => {
    try {
      await window.api.history.clear();
      set({ entries: [], error: null });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
