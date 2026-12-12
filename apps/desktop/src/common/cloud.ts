/** Account, workspace and sync types shared by main, preload and the renderer. */

export type Role = "owner" | "editor" | "viewer";

export type WorkspaceSummary = { id: string; name: string; role: Role };

export type CloudState = {
  /** False when this build has no Supabase project configured: the app is local-only. */
  configured: boolean;
  user: { id: string; email: string; displayName: string } | null;
  workspaces: WorkspaceSummary[];
  /** The workspace being shown; null = Personal (this device only). */
  activeId: string | null;
  /** An invite link opened while signed out, accepted after sign-in. */
  pendingInvite: boolean;
};

export type WorkspaceOverview = {
  id: string;
  name: string;
  myRole: Role;
  members: {
    role: Role;
    joinedAt: string;
    user: { id: string; displayName: string; email: string };
  }[];
  activity: {
    id: string;
    summary: string;
    createdAt: string;
    actor: { displayName: string } | null;
  }[];
  stats: { collections: number; requests: number; environments: number; members: number };
};

export type InviteInfo = {
  token: string;
  inviteUrl: string;
  email: string;
  role: Role;
  expiresAt: string;
};

export type InviteResult = { ok: true; workspaceName: string } | { ok: false; message: string };

export type SyncState = "signed-out" | "offline" | "syncing" | "synced" | "error";

export type SyncStatus = {
  state: SyncState;
  /** When the last full sync finished. */
  lastSyncedAt: string | null;
  /** Local changes waiting to be pushed. */
  pending: number;
  /** A readable reason for `error`. */
  message: string | null;
};

export type ConflictCopy = { entity: "item" | "environment"; name: string; copyName: string };

export const SIGNED_OUT_STATE: CloudState = {
  configured: false,
  user: null,
  workspaces: [],
  activeId: null,
  pendingInvite: false,
};
