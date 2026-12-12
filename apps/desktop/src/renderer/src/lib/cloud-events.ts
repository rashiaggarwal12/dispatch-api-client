import type { CloudState, ConflictCopy, InviteResult, SyncStatus } from "../../../common/cloud";
import { useAuthStore } from "../store/useAuthStore";
import { useEnvStore } from "../store/useEnvStore";
import { useSyncStore } from "../store/useSyncStore";
import { useTreeStore } from "../store/useTreeStore";

/** Load account and sync state, and follow main-process events. Returns an unsubscribe. */
export function startCloud(): () => void {
  const reload = (): void => {
    void useTreeStore.getState().load();
    void useEnvStore.getState().load();
  };
  const offs = [
    window.api.on("auth:changed", (p) => {
      useAuthStore.getState().apply(p as CloudState);
      reload();
    }),
    window.api.on("workspaces:changed", (p) => {
      useAuthStore.getState().apply(p as CloudState);
      reload();
    }),
    window.api.on("remote:updated", reload),
    window.api.on("sync:status", (p) => useSyncStore.getState().setStatus(p as SyncStatus)),
    window.api.on("sync:conflicts", (p) =>
      useSyncStore.getState().addConflicts((p as { copies: ConflictCopy[] }).copies),
    ),
    window.api.on("invite:result", (p) => useAuthStore.getState().setInvite(p as InviteResult)),
  ];
  // Load after subscribing: asking for the state tells main that held notices can be sent.
  void useAuthStore.getState().load();
  void useSyncStore.getState().load();
  return () => {
    for (const off of offs) off();
  };
}
