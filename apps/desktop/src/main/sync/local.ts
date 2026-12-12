import {
  stripSecretValues,
  type EnvVariable,
  type Item,
  type ServerRow,
  type SyncChange,
  type SyncEnvironmentData,
  type SyncItemData,
} from "@dispatch/shared";
import type { LocalStore } from "../store";

type ItemRow = {
  id: string;
  workspace_id: string | null;
  parent_id: string | null;
  kind: Item["kind"];
  name: string;
  sort_order: number;
  data: string;
  version: number;
  updated_at: string;
  deleted: number;
  dirty: number;
};

type EnvRow = {
  id: string;
  workspace_id: string | null;
  name: string;
  data: string;
  version: number;
  updated_at: string;
  deleted: number;
  dirty: number;
};

/** A local change waiting to be pushed, with what's needed to settle it afterwards. */
export type PendingChange = {
  change: SyncChange;
  /** `updated_at` when the change was read; if it moved on, the row was edited during the push. */
  updatedAt: string;
};

/** Key order doesn't matter when comparing synced data. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function itemData(row: ItemRow): SyncItemData {
  const data = JSON.parse(row.data) as Partial<SyncItemData>;
  return {
    workspaceId: row.workspace_id as string,
    parentId: row.parent_id,
    kind: row.kind,
    name: row.name,
    sortOrder: row.sort_order,
    ...(data.request ? { request: data.request } : {}),
    ...(data.auth ? { auth: data.auth } : {}),
    ...(data.variables ? { variables: data.variables } : {}),
    ...(data.description !== undefined ? { description: data.description } : {}),
  };
}

function envData(row: EnvRow): SyncEnvironmentData {
  const data = JSON.parse(row.data) as { variables?: EnvVariable[] };
  // The data column never holds secret values, but strip them again before anything leaves.
  return {
    workspaceId: row.workspace_id as string,
    name: row.name,
    variables: stripSecretValues(data.variables ?? []),
  };
}

/** The sync bookkeeping on top of the local database: what to push, and applying what's pulled. */
export class SyncStore {
  constructor(private readonly store: LocalStore) {}

  private get db() {
    return this.store.db;
  }

  lastSeq(workspaceId: string): number {
    return (
      this.db.get<{ last_seq: number }>("SELECT last_seq FROM sync_state WHERE workspace_id = ?", [
        workspaceId,
      ])?.last_seq ?? 0
    );
  }

  setLastSeq(workspaceId: string, seq: number): void {
    this.db.run(
      `INSERT INTO sync_state (workspace_id, last_seq) VALUES (?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET last_seq = excluded.last_seq`,
      [workspaceId, seq],
    );
  }

  /** Changes that a push would send, parents before children. */
  pending(workspaceId: string): PendingChange[] {
    const items = this.db.all<ItemRow>("SELECT * FROM items WHERE workspace_id = ? AND dirty = 1", [
      workspaceId,
    ]);
    const envs = this.db.all<EnvRow>(
      "SELECT * FROM environments WHERE workspace_id = ? AND dirty = 1",
      [workspaceId],
    );
    const out: (PendingChange & { depth: number })[] = [];
    // A row deleted before it was ever pushed never needs to reach the server.
    const neverPushed = (r: { version: number; deleted: number }) =>
      r.version === 0 && r.deleted === 1;
    for (const row of items) {
      if (neverPushed(row)) {
        this.clean("items", row.id, row.updated_at);
        continue;
      }
      out.push({
        change: {
          entity: "item",
          id: row.id,
          baseVersion: row.version,
          deleted: row.deleted === 1,
          data: itemData(row),
        },
        updatedAt: row.updated_at,
        depth: this.depth(row),
      });
    }
    for (const row of envs) {
      if (neverPushed(row)) {
        this.clean("environments", row.id, row.updated_at);
        continue;
      }
      out.push({
        change: {
          entity: "environment",
          id: row.id,
          baseVersion: row.version,
          deleted: row.deleted === 1,
          data: envData(row),
        },
        updatedAt: row.updated_at,
        depth: 0,
      });
    }
    return out.sort((a, b) => a.depth - b.depth).map(({ depth: _d, ...rest }) => rest);
  }

  private depth(row: ItemRow): number {
    let depth = 0;
    let parent = row.parent_id;
    const seen = new Set([row.id]);
    while (parent && !seen.has(parent) && depth < 100) {
      seen.add(parent);
      depth++;
      parent =
        this.db.get<{ parent_id: string | null }>("SELECT parent_id FROM items WHERE id = ?", [
          parent,
        ])?.parent_id ?? null;
    }
    return depth;
  }

  /** Dirty, live items whose parent is deleted or missing on this device. */
  dirtyOrphans(workspaceId: string): string[] {
    return this.db
      .all<{ id: string }>(
        `SELECT c.id FROM items c LEFT JOIN items p ON p.id = c.parent_id
         WHERE c.workspace_id = ? AND c.dirty = 1 AND c.deleted = 0 AND c.parent_id IS NOT NULL
           AND (p.id IS NULL OR p.deleted = 1)`,
        [workspaceId],
      )
      .map((r) => r.id);
  }

  /** Delete a row locally without touching its version (its tombstone pushes as usual). */
  markDeleted(id: string): void {
    this.db.run("UPDATE items SET deleted = 1, dirty = 1, updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      id,
    ]);
  }

  /** How many changes are waiting to be pushed in these workspaces. */
  pendingCount(workspaceIds: readonly string[]): number {
    if (workspaceIds.length === 0) return 0;
    const marks = workspaceIds.map(() => "?").join(",");
    const where = `workspace_id IN (${marks}) AND dirty = 1 AND NOT (version = 0 AND deleted = 1)`;
    const count = (table: string) =>
      this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, [
        ...workspaceIds,
      ])?.n ?? 0;
    return count("items") + count("environments");
  }

  private clean(table: "items" | "environments", id: string, updatedAt: string): void {
    this.db.run(`UPDATE ${table} SET dirty = 0 WHERE id = ? AND updated_at = ?`, [id, updatedAt]);
  }

  /**
   * Record that a push was applied. If the row was edited while the push was in flight, it keeps
   * its new edits and stays dirty, now based on the server's new version.
   */
  markPushed(entity: SyncChange["entity"], id: string, version: number, updatedAt: string): void {
    const table = entity === "item" ? "items" : "environments";
    this.db.run(
      `UPDATE ${table} SET version = ?, dirty = CASE WHEN updated_at = ? THEN 0 ELSE 1 END WHERE id = ?`,
      [version, updatedAt, id],
    );
  }

  /** Local version and dirty flag of a row, if it exists. */
  local(entity: SyncChange["entity"], id: string): { version: number; dirty: boolean } | undefined {
    const table = entity === "item" ? "items" : "environments";
    const row = this.db.get<{ version: number; dirty: number }>(
      `SELECT version, dirty FROM ${table} WHERE id = ?`,
      [id],
    );
    return row ? { version: row.version, dirty: row.dirty === 1 } : undefined;
  }

  /**
   * Apply a pulled row unless the local copy has unpushed edits (the push settles those) or is
   * already at least as new. Returns whether anything changed.
   */
  applyPulled(row: ServerRow): boolean {
    const local = this.local(row.entity, row.id);
    if (local && (local.dirty || local.version >= row.version)) return false;
    this.overwrite(row);
    return true;
  }

  /** Replace the local row with the server's copy and mark it clean. */
  overwrite(row: ServerRow): void {
    if (row.entity === "item") {
      const { workspaceId, parentId, kind, name, sortOrder, ...rest } = row.data;
      this.db.run(
        `INSERT INTO items (id, workspace_id, parent_id, kind, name, sort_order, data, version, updated_at, deleted, dirty)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(id) DO UPDATE SET
           workspace_id = excluded.workspace_id, parent_id = excluded.parent_id, kind = excluded.kind,
           name = excluded.name, sort_order = excluded.sort_order, data = excluded.data,
           version = excluded.version, updated_at = excluded.updated_at, deleted = excluded.deleted,
           dirty = 0`,
        [
          row.id,
          workspaceId,
          parentId,
          kind,
          name,
          sortOrder,
          JSON.stringify(rest),
          row.version,
          row.updatedAt,
          row.deleted ? 1 : 0,
        ],
      );
      return;
    }
    const variables = stripSecretValues(row.data.variables);
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO environments (id, workspace_id, name, data, version, updated_at, deleted, dirty)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(id) DO UPDATE SET
           workspace_id = excluded.workspace_id, name = excluded.name, data = excluded.data,
           version = excluded.version, updated_at = excluded.updated_at, deleted = excluded.deleted,
           dirty = 0`,
        [
          row.id,
          row.data.workspaceId,
          row.data.name,
          JSON.stringify({ variables }),
          row.version,
          row.updatedAt,
          row.deleted ? 1 : 0,
        ],
      );
      // Local secret values stay, matched by variable id; drop the ones whose variable is gone.
      const keep = new Set(
        row.deleted ? [] : variables.filter((v) => v.secret).map((v) => `env:${row.id}:${v.id}`),
      );
      this.store.secrets.deleteByPrefix(`env:${row.id}:`, keep);
    });
  }

  /** The synced form of a local row, to compare with the server's. */
  syncedForm(entity: SyncChange["entity"], id: string): { deleted: boolean; data: string } | null {
    if (entity === "item") {
      const row = this.db.get<ItemRow>("SELECT * FROM items WHERE id = ?", [id]);
      return row ? { deleted: row.deleted === 1, data: stableStringify(itemData(row)) } : null;
    }
    const row = this.db.get<EnvRow>("SELECT * FROM environments WHERE id = ?", [id]);
    return row ? { deleted: row.deleted === 1, data: stableStringify(envData(row)) } : null;
  }

  /** Forget a workspace on this device: its rows, secrets and sync position. */
  purgeWorkspace(workspaceId: string): void {
    this.db.transaction(() => {
      const envIds = this.db
        .all<{ id: string }>("SELECT id FROM environments WHERE workspace_id = ?", [workspaceId])
        .map((r) => r.id);
      for (const id of envIds) this.store.secrets.deleteByPrefix(`env:${id}:`);
      this.db.run("DELETE FROM items WHERE workspace_id = ?", [workspaceId]);
      this.db.run("DELETE FROM environments WHERE workspace_id = ?", [workspaceId]);
      this.db.run("DELETE FROM sync_state WHERE workspace_id = ?", [workspaceId]);
    });
  }

  /** Workspaces that have rows on this device. */
  workspacesOnDevice(): string[] {
    return this.db
      .all<{ w: string }>(
        `SELECT workspace_id AS w FROM items WHERE workspace_id IS NOT NULL
         UNION SELECT workspace_id FROM environments WHERE workspace_id IS NOT NULL
         UNION SELECT workspace_id FROM sync_state`,
      )
      .map((r) => r.w);
  }
}
