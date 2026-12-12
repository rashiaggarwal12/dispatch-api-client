import type { ServerRow, SyncEntity } from "@dispatch/shared";

export const ROLES = ["owner", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** Higher is more powerful. */
export const ROLE_RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

export type Profile = { id: string; displayName: string; email: string; createdAt: string };
export type Workspace = { id: string; name: string; ownerId: string; createdAt: string };
export type Member = { workspaceId: string; userId: string; role: Role; joinedAt: string };
export type Membership = { workspace: Workspace; role: Role; joinedAt: string };

export type Invite = {
  token: string;
  workspaceId: string;
  email: string;
  role: Exclude<Role, "owner">;
  createdBy: string;
  expiresAt: string;
  acceptedAt: string | null;
};

export type SyncEvent = {
  id: string;
  workspaceId: string;
  seq: number;
  actorId: string | null;
  summary: string;
  createdAt: string;
};

export type CollectionSummary = {
  id: string;
  name: string;
  updatedAt: string;
  updatedBy: string | null;
};

export type CollectionCounts = { requests: number; folders: number };

export type WorkspaceStats = {
  collections: number;
  requests: number;
  environments: number;
  members: number;
};

/** A stored row together with the workspace it belongs to. */
export type StoredRow = ServerRow & { workspaceId: string };

/** Work done inside one push transaction. Pushes to one workspace never run at the same time. */
export type SyncTx = {
  /** Current rows (locked for update) of the given ids. */
  getRows: (entity: SyncEntity, ids: readonly string[]) => Promise<Map<string, StoredRow>>;
  /** `n` new seq numbers, ascending. Unused ones just leave gaps. */
  nextSeqs: (n: number) => Promise<number[]>;
  /** Insert or update rows. */
  writeRows: (rows: ServerRow[], userId: string) => Promise<void>;
  addEvent: (event: {
    workspaceId: string;
    seq: number;
    actorId: string;
    summary: string;
  }) => Promise<void>;
};

/**
 * Everything the API needs from the database. The Postgres version runs against Supabase; an
 * in-memory version backs the unit tests.
 */
export type Repository = {
  getProfiles: (ids: readonly string[]) => Promise<Profile[]>;
  updateDisplayName: (userId: string, displayName: string) => Promise<Profile | null>;

  listMemberships: (userId: string) => Promise<Membership[]>;
  getWorkspace: (id: string) => Promise<Workspace | null>;
  getMember: (workspaceId: string, userId: string) => Promise<Member | null>;
  createWorkspace: (name: string, ownerId: string) => Promise<Workspace>;
  renameWorkspace: (id: string, name: string) => Promise<Workspace | null>;
  deleteWorkspace: (id: string) => Promise<boolean>;
  listMembers: (workspaceId: string) => Promise<Member[]>;
  setMemberRole: (workspaceId: string, userId: string, role: Role) => Promise<Member | null>;
  removeMember: (workspaceId: string, userId: string) => Promise<boolean>;

  createInvite: (invite: Invite) => Promise<void>;
  getInvite: (token: string) => Promise<Invite | null>;
  /** Mark the invite accepted and add the member (keeping an existing membership) atomically. */
  acceptInvite: (token: string, userId: string, acceptedAt: string) => Promise<Member>;

  /** Run a push in one transaction, holding the workspace's sync lock. */
  syncTransaction: <T>(workspaceId: string, fn: (tx: SyncTx) => Promise<T>) => Promise<T>;
  /** Rows with `seq > since`, oldest first, at most `limit`. */
  pull: (workspaceId: string, since: number, limit: number) => Promise<ServerRow[]>;

  listCollections: (workspaceId: string) => Promise<CollectionSummary[]>;
  /** Requests and folders under each collection (not counting deleted ones). */
  collectionCounts: (collectionIds: readonly string[]) => Promise<Map<string, CollectionCounts>>;
  workspaceStats: (workspaceId: string) => Promise<WorkspaceStats>;
  listActivity: (workspaceId: string, limit: number, beforeId?: string) => Promise<SyncEvent[]>;
  deleteEventsBefore: (cutoff: Date) => Promise<number>;

  close: () => Promise<void>;
};
