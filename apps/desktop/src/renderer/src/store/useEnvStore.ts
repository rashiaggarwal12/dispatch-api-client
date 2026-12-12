import { create } from "zustand";
import type { Environment } from "@dispatch/shared";
import { errorMessage } from "../lib/errors";
import { useAuthStore } from "./useAuthStore";

type EnvState = {
  environments: Environment[];
  globalsId: string | null;
  activeId: string | null;
  secretsPersistent: boolean;
  loaded: boolean;
  error: string | null;
  load: () => Promise<void>;
  setActive: (id: string | null) => Promise<void>;
  create: (name: string) => Promise<Environment>;
  save: (env: Environment) => Promise<Environment>;
  remove: (id: string) => Promise<void>;
};

/** Environments, the Globals environment and which one is active. */
export const useEnvStore = create<EnvState>()((set, get) => ({
  environments: [],
  globalsId: null,
  activeId: null,
  secretsPersistent: true,
  loaded: false,
  error: null,

  load: async () => {
    try {
      const s = await window.api.environments.state();
      const activeWs = useAuthStore.getState().cloud.activeId;
      set({
        // Globals plus the environments of the workspace being shown.
        environments: s.environments.filter(
          (e) => e.id === s.globalsId || e.workspaceId === activeWs,
        ),
        globalsId: s.globalsId,
        activeId: s.activeId,
        secretsPersistent: s.secretsPersistent,
        loaded: true,
        error: null,
      });
    } catch (err) {
      set({ loaded: true, error: errorMessage(err) });
    }
  },

  setActive: async (id) => {
    set({ activeId: id });
    try {
      await window.api.environments.setActive(id);
    } catch (err) {
      set({ error: errorMessage(err) });
    }
    await get().load();
  },

  create: async (name) => {
    const env = await window.api.environments.create(name);
    await get().load();
    return env;
  },

  save: async (env) => {
    const saved = await window.api.environments.save(env);
    set((s) => ({ environments: s.environments.map((e) => (e.id === saved.id ? saved : e)) }));
    return saved;
  },

  remove: async (id) => {
    await window.api.environments.delete(id);
    await get().load();
  },
}));
