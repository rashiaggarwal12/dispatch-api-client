import { create } from "zustand";
import type { ConflictCopy, SyncStatus } from "../../../common/cloud";

type SyncStoreState = {
  status: SyncStatus;
  /** Conflict copies from the last sync, shown until dismissed. */
  conflicts: ConflictCopy[];
  load: () => Promise<void>;
  setStatus: (status: SyncStatus) => void;
  addConflicts: (copies: ConflictCopy[]) => void;
  dismissConflicts: () => void;
  syncNow: () => Promise<void>;
};

/** Sync status from the main process. */
export const useSyncStore = create<SyncStoreState>()((set) => ({
  status: { state: "signed-out", lastSyncedAt: null, pending: 0, message: null },
  conflicts: [],
  load: async () => {
    try {
      set({ status: await window.api.sync.status() });
    } catch {
      // Keep the signed-out default.
    }
  },
  setStatus: (status) => set({ status }),
  addConflicts: (copies) => set((s) => ({ conflicts: [...s.conflicts, ...copies].slice(-20) })),
  dismissConflicts: () => set({ conflicts: [] }),
  syncNow: async () => {
    await window.api.sync.now();
  },
}));

/** "Synced 2 min ago", "3 changes pending", … for the status bar. */
export function describeSync(status: SyncStatus, now: number = Date.now()): string {
  switch (status.state) {
    case "signed-out":
      return "Local only";
    case "offline":
      return status.pending > 0
        ? `Offline · ${plural(status.pending, "change")} pending`
        : "Offline";
    case "syncing":
      return "Syncing…";
    case "error":
      return "Sync error";
    case "synced": {
      if (status.pending > 0) return `${plural(status.pending, "change")} pending`;
      return status.lastSyncedAt ? `Synced ${ago(Date.parse(status.lastSyncedAt), now)}` : "Synced";
    }
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function ago(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
