import { randomUUID } from "node:crypto";
import type { ServerRow, SyncEntity } from "@dispatch/shared";
import type {
  CollectionCounts,
  Invite,
  Member,
  Profile,
  Repository,
  Role,
  StoredRow,
  SyncEvent,
  SyncTx,
  Workspace,
} from "./types.js";

type State = {
  profiles: Map<string, Profile>;
  workspaces: Map<string, Workspace>;
  members: Member[];
  invites: Map<string, Invite>;
  rows: Map<string, StoredRow>;
  events: SyncEvent[];
  seq: number;
  eventId: number;
};

function emptyState(): State {
  return {
    profiles: new Map(),
    workspaces: new Map(),
    members: [],
    invites: new Map(),
    rows: new Map(),
    events: [],
    seq: 0,
    eventId: 0,
  };
}

const key = (entity: SyncEntity, id: string): string => `${entity}:${id}`;

/**
 * An in-memory Repository with the same rules as the Postgres one (cascades, locking, sequence).
 * `calls` counts every method call, which stands in for the number of database queries.
 */
export class MemoryRepository implements Repository {
  private state = emptyState();
  private queue: Promise<unknown> = Promise.resolve();
  readonly calls = new Map<string, number>();

  /** Total calls since the last reset. */
  get callCount(): number {
    let n = 0;
    for (const c of this.calls.values()) n += c;
    return n;
  }

  resetCalls(): void {
    this.calls.clear();
  }

  private count(name: string): void {
    this.calls.set(name, (this.calls.get(name) ?? 0) + 1);
  }

  /** Add a user, as the `auth.users` trigger would. */
  addUser(email: string, id: string = randomUUID()): Profile {
    const profile: Profile = {
      id,
      email,
      displayName: email.split("@")[0] ?? email,
      createdAt: new Date().toISOString(),
    };
    this.state.profiles.set(id, profile);
    return profile;
  }

  async getProfiles(ids: readonly string[]): Promise<Profile[]> {
    this.count("getProfiles");
    return ids.flatMap((id) => {
      const p = this.state.profiles.get(id);
      return p ? [{ ...p }] : [];
    });
  }

  async updateDisplayName(userId: string, displayName: string): Promise<Profile | null> {
    this.count("updateDisplayName");
    const p = this.state.profiles.get(userId);
    if (!p) return null;
    p.displayName = displayName;
    return { ...p };
  }

  async listMemberships(userId: string) {
    this.count("listMemberships");
    return this.state.members
      .filter((m) => m.userId === userId)
      .flatMap((m) => {
        const workspace = this.state.workspaces.get(m.workspaceId);
        return workspace
          ? [{ workspace: { ...workspace }, role: m.role, joinedAt: m.joinedAt }]
          : [];
      })
      .sort((a, b) => a.workspace.createdAt.localeCompare(b.workspace.createdAt));
  }

  async getWorkspace(id: string): Promise<Workspace | null> {
    this.count("getWorkspace");
    const w = this.state.workspaces.get(id);
    return w ? { ...w } : null;
  }

  async getMember(workspaceId: string, userId: string): Promise<Member | null> {
    this.count("getMember");
    const m = this.state.members.find((x) => x.workspaceId === workspaceId && x.userId === userId);
    return m ? { ...m } : null;
  }

  async createWorkspace(name: string, ownerId: string): Promise<Workspace> {
    this.count("createWorkspace");
    const now = new Date().toISOString();
    const w: Workspace = { id: randomUUID(), name, ownerId, createdAt: now };
    this.state.workspaces.set(w.id, w);
    this.state.members.push({ workspaceId: w.id, userId: ownerId, role: "owner", joinedAt: now });
    return { ...w };
  }

  async renameWorkspace(id: string, name: string): Promise<Workspace | null> {
    this.count("renameWorkspace");
    const w = this.state.workspaces.get(id);
    if (!w) return null;
    w.name = name;
    return { ...w };
  }

  async deleteWorkspace(id: string): Promise<boolean> {
    this.count("deleteWorkspace");
    if (!this.state.workspaces.delete(id)) return false;
    // ON DELETE CASCADE
    const s = this.state;
    s.members = s.members.filter((m) => m.workspaceId !== id);
    for (const [k, inv] of s.invites) if (inv.workspaceId === id) s.invites.delete(k);
    for (const [k, row] of s.rows) if (row.workspaceId === id) s.rows.delete(k);
    s.events = s.events.filter((e) => e.workspaceId !== id);
    return true;
  }

  async listMembers(workspaceId: string): Promise<Member[]> {
    this.count("listMembers");
    return this.state.members
      .filter((m) => m.workspaceId === workspaceId)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
      .map((m) => ({ ...m }));
  }

  async setMemberRole(workspaceId: string, userId: string, role: Role): Promise<Member | null> {
    this.count("setMemberRole");
    const m = this.state.members.find((x) => x.workspaceId === workspaceId && x.userId === userId);
    if (!m) return null;
    m.role = role;
    return { ...m };
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    this.count("removeMember");
    const before = this.state.members.length;
    this.state.members = this.state.members.filter(
      (m) => !(m.workspaceId === workspaceId && m.userId === userId),
    );
    return this.state.members.length < before;
  }

  async createInvite(invite: Invite): Promise<void> {
    this.count("createInvite");
    this.state.invites.set(invite.token, { ...invite });
  }

  async getInvite(token: string): Promise<Invite | null> {
    this.count("getInvite");
    const inv = this.state.invites.get(token);
    return inv ? { ...inv } : null;
  }

  async acceptInvite(token: string, userId: string, acceptedAt: string): Promise<Member> {
    this.count("acceptInvite");
    const inv = this.state.invites.get(token);
    if (!inv) throw new Error("invite not found");
    inv.acceptedAt = acceptedAt;
    const existing = this.state.members.find(
      (m) => m.workspaceId === inv.workspaceId && m.userId === userId,
    );
    if (existing) return { ...existing };
    const member: Member = {
      workspaceId: inv.workspaceId,
      userId,
      role: inv.role,
      joinedAt: acceptedAt,
    };
    this.state.members.push(member);
    return { ...member };
  }

  async syncTransaction<T>(_workspaceId: string, fn: (tx: SyncTx) => Promise<T>): Promise<T> {
    this.count("syncTransaction");
    const run = async (): Promise<T> => {
      const snapshot = structuredClone(this.state);
      const tx: SyncTx = {
        getRows: async (entity, ids) => {
          const out = new Map<string, StoredRow>();
          for (const id of ids) {
            const row = this.state.rows.get(key(entity, id));
            if (row) out.set(id, structuredClone(row));
          }
          return out;
        },
        nextSeqs: async (n) => Array.from({ length: n }, () => ++this.state.seq),
        writeRows: async (rows, userId) => {
          for (const row of rows) {
            this.state.rows.set(key(row.entity, row.id), {
              ...structuredClone(row),
              updatedBy: userId,
              workspaceId: row.data.workspaceId,
            } as StoredRow);
          }
        },
        addEvent: async (e) => {
          this.state.events.push({
            id: String(++this.state.eventId),
            ...e,
            createdAt: new Date().toISOString(),
          });
        },
      };
      try {
        return await fn(tx);
      } catch (err) {
        this.state = snapshot; // ROLLBACK
        throw err;
      }
    };
    // One transaction at a time, like the per-workspace advisory lock.
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async pull(workspaceId: string, since: number, limit: number): Promise<ServerRow[]> {
    this.count("pull");
    return [...this.state.rows.values()]
      .filter((r) => r.workspaceId === workspaceId && r.seq > since)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map(({ workspaceId: _ws, ...row }) => structuredClone(row) as ServerRow);
  }

  private liveItems(workspaceId: string): StoredRow[] {
    return [...this.state.rows.values()].filter(
      (r) => r.entity === "item" && r.workspaceId === workspaceId && !r.deleted,
    );
  }

  async listCollections(workspaceId: string) {
    this.count("listCollections");
    return this.liveItems(workspaceId)
      .filter((r) => r.entity === "item" && r.data.kind === "collection")
      .sort((a, b) =>
        a.entity === "item" && b.entity === "item" ? a.data.sortOrder - b.data.sortOrder : 0,
      )
      .map((r) => ({
        id: r.id,
        name: r.data.name,
        updatedAt: r.updatedAt,
        updatedBy: r.updatedBy,
      }));
  }

  async collectionCounts(collectionIds: readonly string[]): Promise<Map<string, CollectionCounts>> {
    this.count("collectionCounts");
    const items = [...this.state.rows.values()].filter(
      (r): r is Extract<StoredRow, { entity: "item" }> => r.entity === "item" && !r.deleted,
    );
    const out = new Map<string, CollectionCounts>();
    for (const root of collectionIds) {
      const counts = { requests: 0, folders: 0 };
      const seen = new Set([root]);
      const queue = [root];
      while (queue.length > 0) {
        const parent = queue.shift() as string;
        for (const child of items.filter((i) => i.data.parentId === parent)) {
          if (seen.has(child.id)) continue;
          seen.add(child.id);
          if (child.data.kind === "request") counts.requests++;
          else {
            if (child.data.kind === "folder") counts.folders++;
            queue.push(child.id);
          }
        }
      }
      out.set(root, counts);
    }
    return out;
  }

  async workspaceStats(workspaceId: string) {
    this.count("workspaceStats");
    const items = this.liveItems(workspaceId);
    const kinds = (k: string) =>
      items.filter((r) => r.entity === "item" && r.data.kind === k).length;
    return {
      collections: kinds("collection"),
      requests: kinds("request"),
      environments: [...this.state.rows.values()].filter(
        (r) => r.entity === "environment" && r.workspaceId === workspaceId && !r.deleted,
      ).length,
      members: this.state.members.filter((m) => m.workspaceId === workspaceId).length,
    };
  }

  async listActivity(workspaceId: string, limit: number, beforeId?: string): Promise<SyncEvent[]> {
    this.count("listActivity");
    return this.state.events
      .filter(
        (e) => e.workspaceId === workspaceId && (!beforeId || Number(e.id) < Number(beforeId)),
      )
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  async deleteEventsBefore(cutoff: Date): Promise<number> {
    this.count("deleteEventsBefore");
    const before = this.state.events.length;
    this.state.events = this.state.events.filter((e) => new Date(e.createdAt) >= cutoff);
    return before - this.state.events.length;
  }

  /** Set an event's time (tests only). */
  backdateEvents(createdAt: string): void {
    for (const e of this.state.events) e.createdAt = createdAt;
  }

  async close(): Promise<void> {}
}
