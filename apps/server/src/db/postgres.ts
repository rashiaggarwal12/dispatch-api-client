import postgres from "postgres";
import type { ServerRow, SyncEntity } from "@dispatch/shared";
import type {
  CollectionCounts,
  Invite,
  Member,
  Membership,
  Profile,
  Repository,
  Role,
  StoredRow,
  SyncEvent,
  SyncTx,
  Workspace,
} from "./types.js";

type Sql = postgres.Sql | postgres.TransactionSql;

const iso = (d: Date | string): string =>
  d instanceof Date ? d.toISOString() : new Date(d).toISOString();

type RowRecord = {
  entity: SyncEntity;
  id: string;
  workspace_id: string;
  parent_id: string | null;
  kind: string | null;
  name: string;
  sort_order: number | null;
  data: Record<string, unknown>;
  version: number;
  seq: string;
  deleted: boolean;
  updated_at: Date;
  updated_by: string | null;
};

/** Turn an items/environments row into the wire format. */
function toStored(r: RowRecord): StoredRow {
  const base = {
    id: r.id,
    version: r.version,
    seq: Number(r.seq),
    deleted: r.deleted,
    updatedAt: iso(r.updated_at),
    updatedBy: r.updated_by,
    workspaceId: r.workspace_id,
  };
  if (r.entity === "environment") {
    return {
      ...base,
      entity: "environment",
      data: {
        workspaceId: r.workspace_id,
        name: r.name,
        variables: (r.data["variables"] as never) ?? [],
      },
    };
  }
  return {
    ...base,
    entity: "item",
    data: {
      ...(r.data as object),
      workspaceId: r.workspace_id,
      parentId: r.parent_id,
      kind: r.kind as "collection" | "folder" | "request",
      name: r.name,
      sortOrder: r.sort_order ?? 0,
    },
  };
}

function stripWorkspace({ workspaceId: _ws, ...row }: StoredRow): ServerRow {
  return row as ServerRow;
}

const ITEM_COLUMNS = `'item'::text AS entity, id, workspace_id, parent_id, kind, name, sort_order,
  data, version, seq, deleted, updated_at, updated_by`;
const ENV_COLUMNS = `'environment'::text AS entity, id, workspace_id, NULL::uuid AS parent_id,
  NULL::text AS kind, name, NULL::float8 AS sort_order, data, version, seq, deleted, updated_at, updated_by`;

function toProfile(r: {
  id: string;
  display_name: string;
  email: string | null;
  created_at: Date;
}): Profile {
  return {
    id: r.id,
    displayName: r.display_name,
    email: r.email ?? "",
    createdAt: iso(r.created_at),
  };
}

function toWorkspace(r: {
  id: string;
  name: string;
  owner_id: string;
  created_at: Date;
}): Workspace {
  return { id: r.id, name: r.name, ownerId: r.owner_id, createdAt: iso(r.created_at) };
}

function toMember(r: {
  workspace_id: string;
  user_id: string;
  role: string;
  joined_at: Date;
}): Member {
  return {
    workspaceId: r.workspace_id,
    userId: r.user_id,
    role: r.role as Role,
    joinedAt: iso(r.joined_at),
  };
}

/** True for Supabase's transaction-mode pooler, which listens on port 6543. */
export function usesTransactionPooler(databaseUrl: string): boolean {
  try {
    return new URL(databaseUrl).port === "6543";
  } catch {
    return false;
  }
}

/** The Repository backed by Supabase Postgres, through the service connection string. */
export class PostgresRepository implements Repository {
  private readonly sql: postgres.Sql;

  constructor(databaseUrl: string, opts: { max?: number } = {}) {
    this.sql = postgres(databaseUrl, {
      max: opts.max ?? 10,
      // Supabase's transaction pooler (port 6543) doesn't support prepared
      // statements. Everywhere else they let postgres.js pipeline queries,
      // which saves a round trip per query.
      prepare: !usesTransactionPooler(databaseUrl),
      onnotice: () => undefined,
    });
  }

  async getProfiles(ids: readonly string[]): Promise<Profile[]> {
    if (ids.length === 0) return [];
    const rows = await this.sql<
      { id: string; display_name: string; email: string | null; created_at: Date }[]
    >`
      SELECT p.id, p.display_name, u.email, p.created_at
      FROM profiles p LEFT JOIN auth.users u ON u.id = p.id
      WHERE p.id = ANY(${ids as string[]}::uuid[])`;
    return rows.map(toProfile);
  }

  async updateDisplayName(userId: string, displayName: string): Promise<Profile | null> {
    const rows = await this.sql<{ id: string }[]>`
      UPDATE profiles SET display_name = ${displayName} WHERE id = ${userId} RETURNING id`;
    if (rows.length === 0) return null;
    return (await this.getProfiles([userId]))[0] ?? null;
  }

  async listMemberships(userId: string): Promise<Membership[]> {
    const rows = await this.sql<
      {
        id: string;
        name: string;
        owner_id: string;
        created_at: Date;
        role: string;
        joined_at: Date;
      }[]
    >`
      SELECT w.id, w.name, w.owner_id, w.created_at, m.role, m.joined_at
      FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${userId} ORDER BY w.created_at`;
    return rows.map((r) => ({
      workspace: toWorkspace(r),
      role: r.role as Role,
      joinedAt: iso(r.joined_at),
    }));
  }

  async getWorkspace(id: string): Promise<Workspace | null> {
    const [r] = await this.sql<{ id: string; name: string; owner_id: string; created_at: Date }[]>`
      SELECT id, name, owner_id, created_at FROM workspaces WHERE id = ${id}`;
    return r ? toWorkspace(r) : null;
  }

  async getMember(workspaceId: string, userId: string): Promise<Member | null> {
    const [r] = await this.sql<
      { workspace_id: string; user_id: string; role: string; joined_at: Date }[]
    >`
      SELECT workspace_id, user_id, role, joined_at FROM workspace_members
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    return r ? toMember(r) : null;
  }

  async createWorkspace(name: string, ownerId: string): Promise<Workspace> {
    return this.sql.begin(async (tx) => {
      const [w] = await tx<{ id: string; name: string; owner_id: string; created_at: Date }[]>`
        INSERT INTO workspaces (name, owner_id) VALUES (${name}, ${ownerId})
        RETURNING id, name, owner_id, created_at`;
      if (!w) throw new Error("workspace insert returned nothing");
      await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${w.id}, ${ownerId}, 'owner')`;
      return toWorkspace(w);
    });
  }

  async renameWorkspace(id: string, name: string): Promise<Workspace | null> {
    const [r] = await this.sql<{ id: string; name: string; owner_id: string; created_at: Date }[]>`
      UPDATE workspaces SET name = ${name} WHERE id = ${id} RETURNING id, name, owner_id, created_at`;
    return r ? toWorkspace(r) : null;
  }

  async deleteWorkspace(id: string): Promise<boolean> {
    const rows = await this.sql`DELETE FROM workspaces WHERE id = ${id} RETURNING id`;
    return rows.length > 0;
  }

  async listMembers(workspaceId: string): Promise<Member[]> {
    const rows = await this.sql<
      { workspace_id: string; user_id: string; role: string; joined_at: Date }[]
    >`
      SELECT workspace_id, user_id, role, joined_at FROM workspace_members
      WHERE workspace_id = ${workspaceId} ORDER BY joined_at`;
    return rows.map(toMember);
  }

  async setMemberRole(workspaceId: string, userId: string, role: Role): Promise<Member | null> {
    const [r] = await this.sql<
      { workspace_id: string; user_id: string; role: string; joined_at: Date }[]
    >`
      UPDATE workspace_members SET role = ${role}
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
      RETURNING workspace_id, user_id, role, joined_at`;
    return r ? toMember(r) : null;
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    const rows = await this.sql`
      DELETE FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId} RETURNING user_id`;
    return rows.length > 0;
  }

  async createInvite(invite: Invite): Promise<void> {
    await this.sql`
      INSERT INTO invites (token, workspace_id, email, role, created_by, expires_at)
      VALUES (${invite.token}, ${invite.workspaceId}, ${invite.email}, ${invite.role},
              ${invite.createdBy}, ${invite.expiresAt})`;
  }

  async getInvite(token: string): Promise<Invite | null> {
    const [r] = await this.sql<
      {
        token: string;
        workspace_id: string;
        email: string;
        role: string;
        created_by: string;
        expires_at: Date;
        accepted_at: Date | null;
      }[]
    >`SELECT token, workspace_id, email, role, created_by, expires_at, accepted_at FROM invites WHERE token = ${token}`;
    if (!r) return null;
    return {
      token: r.token,
      workspaceId: r.workspace_id,
      email: r.email,
      role: r.role as Invite["role"],
      createdBy: r.created_by,
      expiresAt: iso(r.expires_at),
      acceptedAt: r.accepted_at ? iso(r.accepted_at) : null,
    };
  }

  async acceptInvite(token: string, userId: string, acceptedAt: string): Promise<Member> {
    return this.sql.begin(async (tx) => {
      const [inv] = await tx<{ workspace_id: string; role: string }[]>`
        UPDATE invites SET accepted_at = ${acceptedAt} WHERE token = ${token}
        RETURNING workspace_id, role`;
      if (!inv) throw new Error("invite not found");
      await tx`
        INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
        VALUES (${inv.workspace_id}, ${userId}, ${inv.role}, ${acceptedAt})
        ON CONFLICT (workspace_id, user_id) DO NOTHING`;
      const [m] = await tx<
        { workspace_id: string; user_id: string; role: string; joined_at: Date }[]
      >`
        SELECT workspace_id, user_id, role, joined_at FROM workspace_members
        WHERE workspace_id = ${inv.workspace_id} AND user_id = ${userId}`;
      if (!m) throw new Error("membership missing after accept");
      return toMember(m);
    });
  }

  async syncTransaction<T>(workspaceId: string, fn: (tx: SyncTx) => Promise<T>): Promise<T> {
    const result = await this.sql.begin(async (sql) => {
      // Pushes to one workspace run one at a time, so seq order equals commit order there
      // and a pull never skips a row committed late. Queries in a transaction run in the
      // order they're issued, so the lock is queued (not awaited) and the reads that follow
      // share its round trip.
      const lock = sql`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))`.execute();
      const tx: SyncTx = {
        getRows: (entity, ids) => this.lockRows(sql, entity, ids),
        nextSeqs: async (n) => {
          if (n === 0) return [];
          const rows = await sql<{ seq: string }[]>`
            SELECT nextval('sync_seq') AS seq FROM generate_series(1, ${n})`;
          return rows.map((r) => Number(r.seq)).sort((a, b) => a - b);
        },
        writeRows: (rows, userId) => this.writeRows(sql, rows, userId),
        addEvent: async (e) => {
          await sql`
            INSERT INTO sync_events (workspace_id, seq, actor_id, summary)
            VALUES (${e.workspaceId}, ${e.seq}, ${e.actorId}, ${e.summary})`;
        },
      };
      try {
        return await fn(tx);
      } finally {
        await lock;
      }
    });
    return result as T;
  }

  private async lockRows(
    sql: Sql,
    entity: SyncEntity,
    ids: readonly string[],
  ): Promise<Map<string, StoredRow>> {
    if (ids.length === 0) return new Map();
    const list = ids as string[];
    const rows =
      entity === "item"
        ? await sql<RowRecord[]>`
            SELECT ${sql.unsafe(ITEM_COLUMNS)} FROM items WHERE id = ANY(${list}::uuid[]) FOR UPDATE`
        : await sql<RowRecord[]>`
            SELECT ${sql.unsafe(ENV_COLUMNS)} FROM environments WHERE id = ANY(${list}::uuid[]) FOR UPDATE`;
    return new Map(rows.map((r) => [r.id, toStored(r)]));
  }

  /** One statement per table, however many rows. */
  private async writeRows(sql: Sql, rows: ServerRow[], userId: string): Promise<void> {
    const items = rows.flatMap((row) => {
      if (row.entity !== "item") return [];
      const { workspaceId, parentId, kind, name, sortOrder, ...rest } = row.data;
      return [
        {
          id: row.id,
          workspace_id: workspaceId,
          parent_id: parentId,
          kind,
          name,
          sort_order: sortOrder,
          data: sql.json(rest as postgres.JSONValue),
          version: row.version,
          seq: row.seq,
          deleted: row.deleted,
          updated_by: userId,
        },
      ];
    });
    const envs = rows.flatMap((row) =>
      row.entity === "environment"
        ? [
            {
              id: row.id,
              workspace_id: row.data.workspaceId,
              name: row.data.name,
              data: sql.json({ variables: row.data.variables } as postgres.JSONValue),
              version: row.version,
              seq: row.seq,
              deleted: row.deleted,
              updated_by: userId,
            },
          ]
        : [],
    );
    const writes: Promise<unknown>[] = [];
    if (items.length > 0) {
      writes.push(
        sql`
        INSERT INTO items ${sql(items)}
        ON CONFLICT (id) DO UPDATE SET parent_id = excluded.parent_id, kind = excluded.kind,
          name = excluded.name, sort_order = excluded.sort_order, data = excluded.data,
          version = excluded.version, seq = excluded.seq, deleted = excluded.deleted,
          updated_by = excluded.updated_by, updated_at = now()`.execute(),
      );
    }
    if (envs.length > 0) {
      writes.push(
        sql`
        INSERT INTO environments ${sql(envs)}
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, data = excluded.data,
          version = excluded.version, seq = excluded.seq, deleted = excluded.deleted,
          updated_by = excluded.updated_by, updated_at = now()`.execute(),
      );
    }
    await Promise.all(writes);
  }

  async pull(workspaceId: string, since: number, limit: number): Promise<ServerRow[]> {
    const rows = await this.sql<RowRecord[]>`
      SELECT * FROM (
        SELECT ${this.sql.unsafe(ITEM_COLUMNS)} FROM items WHERE workspace_id = ${workspaceId} AND seq > ${since}
        UNION ALL
        SELECT ${this.sql.unsafe(ENV_COLUMNS)} FROM environments WHERE workspace_id = ${workspaceId} AND seq > ${since}
      ) r ORDER BY seq LIMIT ${limit}`;
    return rows.map((r) => stripWorkspace(toStored(r)));
  }

  async listCollections(workspaceId: string) {
    const rows = await this.sql<
      { id: string; name: string; updated_at: Date; updated_by: string | null }[]
    >`
      SELECT id, name, updated_at, updated_by FROM items
      WHERE workspace_id = ${workspaceId} AND kind = 'collection' AND NOT deleted
      ORDER BY sort_order, name`;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      updatedAt: iso(r.updated_at),
      updatedBy: r.updated_by,
    }));
  }

  async collectionCounts(collectionIds: readonly string[]): Promise<Map<string, CollectionCounts>> {
    const out = new Map<string, CollectionCounts>(
      collectionIds.map((id) => [id, { requests: 0, folders: 0 }]),
    );
    if (collectionIds.length === 0) return out;
    const rows = await this.sql<{ root: string; requests: string; folders: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT id, id AS root FROM items WHERE id = ANY(${collectionIds as string[]}::uuid[])
        UNION
        SELECT i.id, t.root FROM items i JOIN tree t ON i.parent_id = t.id WHERE NOT i.deleted
      )
      SELECT t.root,
        count(*) FILTER (WHERE i.kind = 'request') AS requests,
        count(*) FILTER (WHERE i.kind = 'folder') AS folders
      FROM tree t JOIN items i ON i.id = t.id
      WHERE t.id <> t.root
      GROUP BY t.root`;
    for (const r of rows)
      out.set(r.root, { requests: Number(r.requests), folders: Number(r.folders) });
    return out;
  }

  async workspaceStats(workspaceId: string) {
    const [r] = await this.sql<
      { collections: string; requests: string; environments: string; members: string }[]
    >`
      SELECT
        (SELECT count(*) FROM items WHERE workspace_id = ${workspaceId} AND kind = 'collection' AND NOT deleted) AS collections,
        (SELECT count(*) FROM items WHERE workspace_id = ${workspaceId} AND kind = 'request' AND NOT deleted) AS requests,
        (SELECT count(*) FROM environments WHERE workspace_id = ${workspaceId} AND NOT deleted) AS environments,
        (SELECT count(*) FROM workspace_members WHERE workspace_id = ${workspaceId}) AS members`;
    return {
      collections: Number(r?.collections ?? 0),
      requests: Number(r?.requests ?? 0),
      environments: Number(r?.environments ?? 0),
      members: Number(r?.members ?? 0),
    };
  }

  async listActivity(workspaceId: string, limit: number, beforeId?: string): Promise<SyncEvent[]> {
    const rows = await this.sql<
      {
        id: string;
        workspace_id: string;
        seq: string;
        actor_id: string | null;
        summary: string;
        created_at: Date;
      }[]
    >`
      SELECT id, workspace_id, seq, actor_id, summary, created_at FROM sync_events
      WHERE workspace_id = ${workspaceId} ${beforeId ? this.sql`AND id < ${beforeId}` : this.sql``}
      ORDER BY id DESC LIMIT ${limit}`;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: r.workspace_id,
      seq: Number(r.seq),
      actorId: r.actor_id,
      summary: r.summary,
      createdAt: iso(r.created_at),
    }));
  }

  async deleteEventsBefore(cutoff: Date): Promise<number> {
    const rows = await this.sql`DELETE FROM sync_events WHERE created_at < ${cutoff} RETURNING id`;
    return rows.length;
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
