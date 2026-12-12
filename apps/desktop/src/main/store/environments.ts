import { EnvironmentSchema, newId, type EnvVariable, type Environment } from "@dispatch/shared";
import type { SecretStore } from "../secrets";
import type { LocalDb } from "./db";
import type { KvRepo } from "./kv";

type EnvRow = {
  id: string;
  workspace_id: string | null;
  name: string;
  data: string;
  version: number;
  updated_at: string;
  deleted: number;
};

export const GLOBALS_NAME = "Globals";
const GLOBALS_KEY = "globals-environment-id";
const ACTIVE_KEY = "active-environment-id";

function secretKey(envId: string, varId: string): string {
  return `env:${envId}:${varId}`;
}

/**
 * Environments and the local `Globals` environment. Secret variable values are kept in the
 * SecretStore; the `data` column only ever holds them as empty strings, so they are never synced.
 */
export class EnvironmentsRepo {
  /** The workspace being shown (null = Personal). The active environment is kept per workspace. */
  scope: string | null = null;

  constructor(
    private readonly db: LocalDb,
    private readonly kv: KvRepo,
    private readonly secrets: SecretStore,
  ) {}

  private fromRow(row: EnvRow): Environment {
    const data = JSON.parse(row.data) as { variables?: EnvVariable[] };
    const variables = (data.variables ?? []).map((v) =>
      v.secret ? { ...v, value: this.secrets.get(secretKey(row.id, v.id)) ?? "" } : v,
    );
    return EnvironmentSchema.parse({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      variables,
      version: row.version,
      updatedAt: row.updated_at,
      deleted: row.deleted === 1,
    });
  }

  /** Every environment that isn't deleted, `Globals` first, then by name. */
  list(): Environment[] {
    const globalsId = this.globalsId();
    return this.db
      .all<EnvRow>("SELECT * FROM environments WHERE deleted = 0 ORDER BY name COLLATE NOCASE")
      .map((r) => this.fromRow(r))
      .sort((a, b) => Number(b.id === globalsId) - Number(a.id === globalsId));
  }

  get(id: string): Environment | undefined {
    const row = this.db.get<EnvRow>("SELECT * FROM environments WHERE id = ?", [id]);
    return row ? this.fromRow(row) : undefined;
  }

  /** Insert or update an environment. Secret values go to the SecretStore. */
  save(input: Environment): Environment {
    const env = EnvironmentSchema.parse({ ...input, updatedAt: new Date().toISOString() });
    const globalsId = this.globalsId();
    if (env.id === globalsId && (env.name !== GLOBALS_NAME || env.deleted)) {
      throw new Error("The Globals environment can't be renamed or deleted.");
    }
    const stored = env.variables.map((v) => (v.secret ? { ...v, value: "" } : v));
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO environments (id, workspace_id, name, data, version, updated_at, deleted, dirty)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           workspace_id = excluded.workspace_id, name = excluded.name, data = excluded.data,
           updated_at = excluded.updated_at, deleted = excluded.deleted, dirty = 1`,
        [
          env.id,
          env.workspaceId,
          env.name,
          JSON.stringify({ variables: stored }),
          env.version,
          env.updatedAt,
          env.deleted ? 1 : 0,
        ],
      );
      const keep = new Set<string>();
      for (const v of env.variables) {
        if (!v.secret || env.deleted) continue;
        keep.add(secretKey(env.id, v.id));
        this.secrets.set(secretKey(env.id, v.id), v.value);
      }
      this.secrets.deleteByPrefix(`env:${env.id}:`, keep);
    });
    return env;
  }

  create(name: string, workspaceId: string | null = null): Environment {
    return this.save({
      id: newId(),
      workspaceId,
      name,
      variables: [],
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    });
  }

  /** Mark an environment deleted (a tombstone for sync) and drop its secrets. */
  delete(id: string): void {
    const env = this.get(id);
    if (!env || env.deleted) return;
    this.save({ ...env, deleted: true });
    if (this.getActiveId() === id) this.setActiveId(null);
  }

  private globalsId(): string | undefined {
    return this.kv.get<string>(GLOBALS_KEY);
  }

  /** The local Globals environment, created on first use. */
  globals(): Environment {
    const id = this.globalsId();
    const existing = id ? this.get(id) : undefined;
    if (existing && !existing.deleted) return existing;
    return this.db.transaction(() => {
      const env = this.save({
        id: newId(),
        workspaceId: null,
        name: GLOBALS_NAME,
        variables: [],
        version: 0,
        updatedAt: new Date().toISOString(),
        deleted: false,
      });
      this.kv.set(GLOBALS_KEY, env.id);
      return env;
    });
  }

  isGlobals(id: string): boolean {
    return this.globalsId() === id;
  }

  private activeKey(): string {
    return this.scope === null ? ACTIVE_KEY : `${ACTIVE_KEY}:${this.scope}`;
  }

  /** The active environment of the current workspace, if it still exists there. */
  getActiveId(): string | null {
    const id = this.kv.get<string>(this.activeKey());
    if (!id) return null;
    const env = this.get(id);
    return env && !env.deleted && !this.isGlobals(id) && env.workspaceId === this.scope ? id : null;
  }

  setActiveId(id: string | null): void {
    if (id === null) {
      this.kv.delete(this.activeKey());
      return;
    }
    const env = this.get(id);
    if (!env || env.deleted) throw new Error("That environment doesn't exist.");
    if (this.isGlobals(id)) throw new Error("Globals are always active.");
    if (env.workspaceId !== this.scope) {
      throw new Error("That environment belongs to another workspace.");
    }
    this.kv.set(this.activeKey(), id);
  }
}
