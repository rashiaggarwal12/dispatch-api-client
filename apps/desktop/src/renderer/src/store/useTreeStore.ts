import { create } from "zustand";
import { newId, type Item, type RequestDef } from "@dispatch/shared";
import { errorMessage } from "../lib/errors";
import { useAuthStore } from "./useAuthStore";
import { newDefaultRequest } from "./useSettingsStore";
import { useTabsStore } from "./useTabsStore";

type TreeState = {
  /** The tree of the workspace being shown. */
  items: Item[];
  /** Items of every workspace on this device (open tabs may belong to another one). */
  allItems: Item[];
  loaded: boolean;
  error: string | null;
  load: () => Promise<void>;
  createCollection: (name: string) => Promise<Item>;
  /** Save a draft into an existing request item. */
  saveRequest: (itemId: string, draft: RequestDef) => Promise<Item>;
  /** Save a draft as a new request at the end of a collection. */
  saveRequestAs: (parentId: string, name: string, draft: RequestDef) => Promise<Item>;
  /** Save changes to an item (name, auth, variables). */
  saveItem: (item: Item) => Promise<Item>;
  createChild: (parentId: string, kind: "folder" | "request", name: string) => Promise<Item>;
  move: (id: string, parentId: string | null, beforeId: string | null) => Promise<void>;
  remove: (id: string) => Promise<number>;
  duplicate: (id: string) => Promise<Item>;
};

const message = errorMessage;

/** A cache of the local item tree (collections, folders and requests). */
export const useTreeStore = create<TreeState>()((set, get) => ({
  items: [],
  allItems: [],
  loaded: false,
  error: null,

  load: async () => {
    try {
      const all = await window.api.items.list();
      const activeId = useAuthStore.getState().cloud.activeId;
      set({
        items: all.filter((i) => i.workspaceId === activeId),
        allItems: all,
        loaded: true,
        error: null,
      });
      useTabsStore.getState().syncWithTree(all);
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

  saveItem: async (item) => {
    const saved = await window.api.items.save(item);
    await get().load();
    return saved;
  },

  createChild: async (parentId, kind, name) => {
    const item = await window.api.items.create({
      parentId,
      kind,
      name,
      ...(kind === "request" ? { request: newDefaultRequest({ auth: { type: "inherit" } }) } : {}),
    });
    await get().load();
    return item;
  },

  move: async (id, parentId, beforeId) => {
    try {
      await window.api.items.move({ id, parentId, beforeId });
    } finally {
      await get().load();
    }
  },

  remove: async (id) => {
    const n = await window.api.items.delete(id);
    await get().load();
    return n;
  },

  duplicate: async (id) => {
    const item = await window.api.items.duplicate(id);
    await get().load();
    return item;
  },
}));
