import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, type SyncChange } from "@dispatch/shared";
import { PostgresRepository } from "../src/db/postgres.js";
import { push } from "../src/sync/push.js";
import { pull } from "../src/sync/pull.js";
import { collectionChange, requestChange } from "./helpers.js";

/**
 * Runs against a real Supabase database with the migrations applied. Skipped unless
 * SUPABASE_TEST_DB_URL is set. Creates two auth users and removes everything it made.
 */
const url = process.env.SUPABASE_TEST_DB_URL;

describe.skipIf(!url)("PostgresRepository against Supabase", () => {
  const users = [
    { id: randomUUID(), email: `dispatch-test-${randomUUID()}@example.test` },
    { id: randomUUID(), email: `dispatch-test-${randomUUID()}@example.test` },
  ] as const;
  let admin: postgres.Sql;
  let repo: PostgresRepository;
  const workspaces: string[] = [];

  beforeAll(async () => {
    admin = postgres(url as string, { prepare: false, max: 1 });
    repo = new PostgresRepository(url as string, { max: 4 });
    for (const u of users) {
      await admin`INSERT INTO auth.users (id, email, aud, role) VALUES (${u.id}, ${u.email}, 'authenticated', 'authenticated')`;
    }
  });

  afterAll(async () => {
    if (!admin) return;
    for (const id of workspaces) await admin`DELETE FROM workspaces WHERE id = ${id}`;
    for (const u of users) await admin`DELETE FROM auth.users WHERE id = ${u.id}`;
    await repo.close();
    await admin.end();
  });

  it("creates profiles from auth users", async () => {
    const profiles = await repo.getProfiles(users.map((u) => u.id));
    expect(profiles.map((p) => p.displayName).sort()).toEqual(
      users.map((u) => u.email.split("@")[0]).sort(),
    );
  });

  it("pushes, pulls, conflicts and counts", async () => {
    const [owner] = users;
    const ws = await repo.createWorkspace("Integration", owner.id);
    workspaces.push(ws.id);
    const col = collectionChange(ws.id, "Users API");
    const folder: SyncChange = {
      entity: "item",
      id: newId(),
      baseVersion: 0,
      deleted: false,
      data: { workspaceId: ws.id, parentId: col.id, kind: "folder", name: "Admin", sortOrder: 1 },
    };
    const first = await push(repo, owner, {
      workspaceId: ws.id,
      changes: [col, folder, requestChange(ws.id, folder.id), requestChange(ws.id, col.id)],
    });
    expect(first.applied).toHaveLength(4);

    const stale = await push(repo, owner, {
      workspaceId: ws.id,
      changes: [{ ...col, baseVersion: 0 }],
    });
    expect(stale.conflicts[0]?.server.version).toBe(1);

    const pulled = await pull(repo, owner, { workspaceId: ws.id, since: 0, limit: 1000 });
    expect(pulled.changes.map((c) => c.id)).toEqual(first.applied.map((a) => a.id));
    expect((await repo.collectionCounts([col.id])).get(col.id)).toEqual({
      requests: 2,
      folders: 1,
    });
    expect((await repo.listActivity(ws.id, 10))[0]?.summary).toMatch(/synced 4 changes$/);
  });

  it("gives concurrent pushes distinct, ordered seq numbers", async () => {
    const [owner] = users;
    const ws = await repo.createWorkspace("Concurrency", owner.id);
    workspaces.push(ws.id);
    await Promise.all(
      Array.from({ length: 8 }, () =>
        push(repo, owner, { workspaceId: ws.id, changes: [collectionChange(ws.id)] }),
      ),
    );
    const seqs = (
      await pull(repo, owner, { workspaceId: ws.id, since: 0, limit: 1000 })
    ).changes.map((c) => c.seq);
    expect(new Set(seqs).size).toBe(8);
  });
});
