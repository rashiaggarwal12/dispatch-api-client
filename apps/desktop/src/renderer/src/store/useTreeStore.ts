import { create } from "zustand";
import { newId, type Item, type RequestDef } from "@dispatch/shared";

type TreeState = {
  items: Item[];
  loaded: boolean;
  error: string | null;
  load: () => Promise<void>;
  createCollection: (name: string) => Promise<Item>;
  /** Save a draft into an existing request item. */
  saveRequest: (itemId: string, draft: RequestDef) => Promise<Item>;
  /** Save a draft as a new request at the end of a collection. */
  saveRequestAs: (parentId: string, name: string, draft: RequestDef) => Promise<Item>;
};

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A cache of the local item tree (collections, folders and requests). */
export const useTreeStore = create<TreeState>()((set, get) => ({
  items: [],
  loaded: false,
  error: null,

  load: async () => {
    try {
      const items = await window.api.items.list();
      set({ items, loaded: true, error: null });
    } catch (err) {
      set({ loaded: true, error: message(err) });
    }
  },

  createCollection: async (name) => {
    const item = await window.api.items.createCollection(name);
    await get().load();
    return item;
  },

  saveRequest: async (itemId, draft) => {
    const existing = await window.api.items.get(itemId);
    if (!existing) throw new Error("This request no longer exists. Use Save as instead.");
    const saved = await window.api.items.save({ ...existing, request: draft });
    await get().load();
    return saved;
  },

  saveRequestAs: async (parentId, name, draft) => {
    const siblings = get().items.filter((i) => i.parentId === parentId);
    const sortOrder = siblings.reduce((m, i) => Math.max(m, i.sortOrder), 0) + 1;
    const saved = await window.api.items.save({
      id: newId(),
      workspaceId: null,
      parentId,
      kind: "request",
      name,
      sortOrder,
      request: draft,
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    });
    await get().load();
    return saved;
  },
}));
