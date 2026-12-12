import { create } from "zustand";
import { SIGNED_OUT_STATE, type CloudState, type InviteResult } from "../../../common/cloud";
import { errorMessage } from "../lib/errors";
import { useEnvStore } from "./useEnvStore";
import { useTreeStore } from "./useTreeStore";

type AuthState = {
  cloud: CloudState;
  loaded: boolean;
  /** The last invite outcome, shown until dismissed. */
  invite: InviteResult | null;
  error: string | null;
  load: () => Promise<void>;
  /** Apply a new state from main and reload what the active workspace decides. */
  apply: (next: CloudState) => void;
  setActive: (id: string | null) => Promise<void>;
  signOut: () => Promise<void>;
  setInvite: (result: InviteResult | null) => void;
};

/** Who's signed in, their workspaces, and which one is shown. */
export const useAuthStore = create<AuthState>()((set, get) => ({
  cloud: SIGNED_OUT_STATE,
  loaded: false,
  invite: null,
  error: null,

  load: async () => {
    try {
      get().apply(await window.api.workspaces.state());
      set({ loaded: true });
    } catch (err) {
      set({ loaded: true, error: errorMessage(err) });
    }
  },

  apply: (next) => {
    const before = get().cloud;
    set({ cloud: next, error: null });
    if (before.activeId !== next.activeId || before.user?.id !== next.user?.id) {
      void useTreeStore.getState().load();
      void useEnvStore.getState().load();
    }
  },

  setActive: async (id) => {
    try {
      get().apply(await window.api.workspaces.setActive(id));
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },

  signOut: async () => {
    try {
      get().apply(await window.api.auth.signOut());
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },

  setInvite: (invite) => set({ invite }),
}));

/** The signed-in user's role in the workspace being shown (null = Personal). */
export function selectActiveRole(s: AuthState): "owner" | "editor" | "viewer" | null {
  const id = s.cloud.activeId;
  return id ? (s.cloud.workspaces.find((w) => w.id === id)?.role ?? null) : null;
}
