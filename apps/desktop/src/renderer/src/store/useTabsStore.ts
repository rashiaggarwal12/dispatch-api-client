import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import {
  newId,
  newRequestDef,
  paramsFromUrl,
  urlWithParams,
  type Item,
  type KeyValue,
  type RequestDef,
} from "@dispatch/shared";
import type { Session, Tab } from "../../../common/schemas";
import { newDefaultRequest } from "./useSettingsStore";

export const SCRATCH_NAME = "Untitled request";

type TabsState = {
  tabs: Tab[];
  activeTabId: string | null;
  loaded: boolean;
  /** Load the saved session (or start with one scratch tab). */
  init: () => Promise<void>;
  newTab: (draft?: RequestDef, name?: string) => string;
  /** Open a saved request, or switch to its tab if it is already open. */
  openItem: (item: Item) => string;
  closeTab: (id: string) => void;
  setActive: (id: string) => void;
  cycle: (step: 1 | -1) => void;
  /** Change the draft of a tab and mark it unsaved. */
  updateDraft: (id: string, recipe: (draft: RequestDef) => void) => void;
  setUrl: (id: string, url: string) => void;
  setParams: (id: string, params: KeyValue[]) => void;
  /** The tab's draft was saved as `item`. */
  markSaved: (id: string, item: Item) => void;
  /** Keep tabs of saved items in step with the tree: renames, and items that were deleted. */
  syncWithTree: (items: Item[]) => void;
};

export const useTabsStore = create<TabsState>()(
  immer((set, get) => ({
    tabs: [],
    activeTabId: null,
    loaded: false,

    init: async () => {
      let session: Session = { tabs: [], activeTabId: null };
      try {
        session = await window.api.settings.getSession();
      } catch {
        // Start fresh if the saved session can't be read.
      }
      set((s) => {
        s.tabs = session.tabs;
        s.activeTabId =
          session.tabs.find((t) => t.id === session.activeTabId)?.id ?? session.tabs[0]?.id ?? null;
        s.loaded = true;
      });
      if (get().tabs.length === 0) get().newTab();
    },

    newTab: (draft = newDefaultRequest(), name = SCRATCH_NAME) => {
      const id = newId();
      set((s) => {
        s.tabs.push({ id, itemId: null, name, draft, dirty: false });
        s.activeTabId = id;
      });
      return id;
    },

    openItem: (item) => {
      const open = get().tabs.find((t) => t.itemId === item.id);
      if (open) {
        set((s) => {
          s.activeTabId = open.id;
        });
        return open.id;
      }
      const id = newId();
      set((s) => {
        s.tabs.push({
          id,
          itemId: item.id,
          name: item.name,
          draft: item.request ?? newRequestDef(),
          dirty: false,
        });
        s.activeTabId = id;
      });
      return id;
    },

    closeTab: (id) => {
      set((s) => {
        const index = s.tabs.findIndex((t) => t.id === id);
        if (index === -1) return;
        s.tabs.splice(index, 1);
        if (s.activeTabId === id) {
          s.activeTabId = s.tabs[Math.min(index, s.tabs.length - 1)]?.id ?? null;
        }
      });
      if (get().tabs.length === 0) get().newTab();
    },

    setActive: (id) =>
      set((s) => {
        if (s.tabs.some((t) => t.id === id)) s.activeTabId = id;
      }),

    cycle: (step) =>
      set((s) => {
        if (s.tabs.length === 0) return;
        const index = s.tabs.findIndex((t) => t.id === s.activeTabId);
        const next = (index + step + s.tabs.length) % s.tabs.length;
        s.activeTabId = s.tabs[next]?.id ?? s.activeTabId;
      }),

    updateDraft: (id, recipe) =>
      set((s) => {
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab) return;
        recipe(tab.draft);
        tab.dirty = true;
      }),

    setUrl: (id, url) =>
      get().updateDraft(id, (d) => {
        d.url = url;
        d.params = paramsFromUrl(url, d.params);
      }),

    setParams: (id, params) =>
      get().updateDraft(id, (d) => {
        d.params = params;
        d.url = urlWithParams(d.url, params);
      }),

    markSaved: (id, item) =>
      set((s) => {
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab) return;
        tab.itemId = item.id;
        tab.name = item.name;
        tab.dirty = false;
      }),

    syncWithTree: (items) =>
      set((s) => {
        const byId = new Map(items.map((i) => [i.id, i]));
        for (const tab of s.tabs) {
          if (!tab.itemId) continue;
          const item = byId.get(tab.itemId);
          if (!item || item.deleted) {
            // The request is gone: keep the draft as an unsaved scratch request.
            tab.itemId = null;
            tab.dirty = true;
          } else if (item.name !== tab.name) {
            tab.name = item.name;
          }
        }
      }),
  })),
);

export function selectActiveTab(s: TabsState): Tab | undefined {
  return s.tabs.find((t) => t.id === s.activeTabId);
}

/** Save open tabs shortly after every change, so they come back after a restart. */
export function persistTabs(delayMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = (): void => {
    const { tabs, activeTabId, loaded } = useTabsStore.getState();
    if (!loaded) return;
    window.api.settings.saveSession({ tabs, activeTabId }).catch(() => undefined);
  };
  const unsubscribe = useTabsStore.subscribe((state, prev) => {
    if (state.tabs === prev.tabs && state.activeTabId === prev.activeTabId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  });
  const onUnload = (): void => flush();
  window.addEventListener("beforeunload", onUnload);
  return () => {
    unsubscribe();
    window.removeEventListener("beforeunload", onUnload);
    if (timer) clearTimeout(timer);
  };
}
