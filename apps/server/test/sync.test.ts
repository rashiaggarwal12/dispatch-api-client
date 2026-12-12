import { describe, expect, it, vi } from "vitest";
import { newId, type PullResponse, type PushResponse, type SyncChange } from "@dispatch/shared";
import { scheduleEventCleanup } from "../src/cleanup.js";
import { collectionChange, requestChange, setup } from "./helpers.js";

async function workspace() {
  const ctx = await setup();
  const owner = await ctx.user("riya@x.test");
  const viewer = await ctx.user("vee@x.test");
  const outsider = await ctx.user("out@x.test");
  const ws = (await owner.call("POST", "/api/v1/workspaces", { name: "Team" })).json() as {
    id: string;
  };
  const invite = (
    await owner.call("POST", `/api/v1/workspaces/${ws.id}/invites`, {
      email: "vee@x.test",
      role: "viewer",
    })
  ).json() as { token: string };
  await viewer.call("POST", `/api/v1/invites/${invite.token}/accept`);
  const push = async (changes: SyncChange[], as = owner) =>
    as.call("POST", "/api/v1/sync/push", { workspaceId: ws.id, changes });
  const pull = async (since = 0, limit?: number, as = owner) =>
    as.call(
      "GET",
      `/api/v1/sync/pull?workspaceId=${ws.id}&since=${since}${limit ? `&limit=${limit}` : ""}`,
    );
  return { ...ctx, owner, viewer, outsider, ws, push, pull };
}

describe("push", () => {
  it("inserts new rows at version 1 and pulls them back in seq order", async () => {
    const { ws, push, pull } = await workspace();
    const col = collectionChange(ws.id, "Users API");
    const req = requestChange(ws.id, col.id);
    const res = await push([req, col]); // parent after child in the same push is fine
    expect(res.statusCode).toBe(200);
    const body = res.json() as PushResponse;
    expect(body.conflicts).toEqual([]);
    expect(body.applied.map((a) => [a.id, a.entity, a.version])).toEqual([
      [req.id, "item", 1],
      [col.id, "item", 1],
    ]);

    const pulled = (await pull()).json() as PullResponse;
    expect(pulled.changes.map((c) => c.id)).toEqual([req.id, col.id]);
    expect(pulled.nextSince).toBe(body.applied[1]?.seq);
    expect(pulled.hasMore).toBe(false);
    expect(pulled.changes[0]).toMatchObject({ entity: "item", version: 1, deleted: false });
    expect(pulled.changes[0]).not.toHaveProperty("workspaceId");
    expect(((await pull(pulled.nextSince)).json() as PullResponse).changes).toEqual([]);
  });

  it("updates on a matching baseVersion and returns conflicts otherwise", async () => {
    const { ws, push } = await workspace();
    const col = collectionChange(ws.id, "One");
    await push([col]);
    const update = { ...col, baseVersion: 1, data: { ...col.data, name: "Two" } } as SyncChange;
    const ok = (await push([update])).json() as PushResponse;
    expect(ok.applied[0]?.version).toBe(2);

    const stale = (
      await push([{ ...update, data: { ...update.data, name: "Three" } } as SyncChange])
    ).json() as PushResponse;
    expect(stale.applied).toEqual([]);
    expect(stale.conflicts).toHaveLength(1);
    expect(stale.conflicts[0]).toMatchObject({
      id: col.id,
      entity: "item",
      server: { version: 2, data: { name: "Two" } },
    });

    const tombstone = (
      await push([{ ...update, baseVersion: 2, deleted: true }])
    ).json() as PushResponse;
    expect(tombstone.applied[0]?.version).toBe(3);
  });

  it("inserts a row with a positive baseVersion the server doesn't have", async () => {
    const { ws, push } = await workspace();
    const res = (
      await push([{ ...collectionChange(ws.id), baseVersion: 4 }])
    ).json() as PushResponse;
    expect(res.applied[0]?.version).toBe(1);
  });

  it("syncs environments but never secret values", async () => {
    const { ws, push, pull } = await workspace();
    const env = (secretValue: string): SyncChange => ({
      entity: "environment",
      id: envId,
      baseVersion: 0,
      deleted: false,
      data: {
        workspaceId: ws.id,
        name: "Staging",
        variables: [
          {
            id: newId(),
            key: "baseUrl",
            value: "https://staging.test",
            enabled: true,
            secret: false,
          },
          { id: newId(), key: "token", value: secretValue, enabled: true, secret: true },
        ],
      },
    });
    const envId = newId();
    const leaked = await push([env("sk_live_123")]);
    expect(leaked.statusCode).toBe(400);
    expect(leaked.json().error).toMatchObject({
      code: "VALIDATION_ERROR",
      field: "changes.0.data.variables.1.value",
    });
    expect(JSON.stringify(leaked.json())).not.toContain("sk_live_123");

    expect((await push([env("")])).statusCode).toBe(200);
    const pulled = (await pull()).json() as PullResponse;
    expect(pulled.changes[0]).toMatchObject({ entity: "environment", data: { name: "Staging" } });
  });

  it("rejects bad parents, mismatched workspaces and duplicates without writing anything", async () => {
    const { ws, push, pull, owner } = await workspace();
    const col = collectionChange(ws.id);
    const req = requestChange(ws.id, col.id);
    await push([col, req]);

    const cases: [SyncChange[], string][] = [
      [[requestChange(ws.id, newId())], "changes.0.data.parentId"],
      [[requestChange(ws.id, req.id)], "changes.0.data.parentId"],
      [
        [{ ...collectionChange(ws.id), data: { ...col.data, parentId: col.id } } as SyncChange],
        "changes.0.data.parentId",
      ],
      [
        [{ ...requestChange(ws.id, col.id), data: { ...req.data, parentId: null } } as SyncChange],
        "changes.0.data.parentId",
      ],
      [[collectionChange(newId())], "changes.0.data.workspaceId"],
      [[col, col], "changes.1.id"],
    ];
    for (const [changes, field] of cases) {
      const res = await push(changes);
      expect(res.statusCode, field).toBe(400);
      expect(res.json().error.field).toBe(field);
    }

    // A good change in the same push as a bad one isn't applied either.
    const good = collectionChange(ws.id, "Should not exist");
    expect((await push([good, requestChange(ws.id, newId())])).statusCode).toBe(400);
    expect(((await pull()).json() as PullResponse).changes).toHaveLength(2);

    // Ids are global: another workspace can't take over this one's rows.
    const other = (await owner.call("POST", "/api/v1/workspaces", { name: "Other" })).json() as {
      id: string;
    };
    const hijack = await owner.call("POST", "/api/v1/sync/push", {
      workspaceId: other.id,
      changes: [{ ...col, data: { ...col.data, workspaceId: other.id } }],
    });
    expect(hijack.statusCode).toBe(400);
    expect(hijack.json().error.field).toBe("changes.0.id");
  });

  it("reports a stale edit under a deleted parent as a conflict, not a validation error", async () => {
    const { ws, push } = await workspace();
    const col = collectionChange(ws.id);
    const req = requestChange(ws.id, col.id);
    await push([col, req]);
    await push([
      { ...col, baseVersion: 1, deleted: true },
      { ...req, baseVersion: 1, deleted: true },
    ]);
    const res = await push([
      { ...req, baseVersion: 1, data: { ...req.data, name: "Edited" } } as SyncChange,
    ]);
    expect(res.statusCode).toBe(200);
    const body = res.json() as PushResponse;
    expect(body.conflicts[0]).toMatchObject({ id: req.id, server: { deleted: true, version: 2 } });
  });

  it("limits a push to 500 changes", async () => {
    const { ws, push } = await workspace();
    const many = Array.from({ length: 501 }, () => collectionChange(ws.id));
    const res = await push(many);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.field).toBe("changes");
    expect((await push(many.slice(0, 500))).statusCode).toBe(200);
  });

  it("enforces roles: viewers pull, editors push, outsiders see nothing", async () => {
    const { ws, push, pull, viewer, outsider } = await workspace();
    await push([collectionChange(ws.id)]);
    expect((await push([collectionChange(ws.id)], viewer)).statusCode).toBe(403);
    expect(((await pull(0, undefined, viewer)).json() as PullResponse).changes).toHaveLength(1);
    expect((await pull(0, undefined, outsider)).statusCode).toBe(404);
    expect((await push([collectionChange(ws.id)], outsider)).statusCode).toBe(404);
  });

  it("writes one activity event per push", async () => {
    const { ws, push, owner } = await workspace();
    const col = collectionChange(ws.id, "Users API");
    await push([col]);
    await push([requestChange(ws.id, col.id, "/users"), requestChange(ws.id, col.id, "/orders")]);
    const res = await owner.gql(
      `query($id: ID!) { workspace(id: $id) { activity { summary actor { displayName } } } }`,
      {
        id: ws.id,
      },
    );
    const activity = (res.data?.workspace as { activity: { summary: string }[] }).activity;
    expect(activity.map((a) => a.summary)).toEqual([
      "riya synced 2 changes",
      "riya created Users API",
    ]);
  });

  it("pages pulls with limit and hasMore", async () => {
    const { ws, push, pull } = await workspace();
    await push(Array.from({ length: 5 }, (_, i) => collectionChange(ws.id, `C${i}`)));
    const first = (await pull(0, 2)).json() as PullResponse;
    expect(first.changes).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const rest = (await pull(first.nextSince, 10)).json() as PullResponse;
    expect(rest.changes.map((c) => c.data.name)).toEqual(["C2", "C3", "C4"]);
    expect(rest.hasMore).toBe(false);
    expect((await pull(0, 1001)).statusCode).toBe(400);
  });

  it("serializes concurrent pushes so seq numbers never repeat", async () => {
    const { ws, push, pull } = await workspace();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => push([collectionChange(ws.id), collectionChange(ws.id)])),
    );
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    const seqs = ((await pull()).json() as PullResponse).changes.map((c) => c.seq);
    expect(new Set(seqs).size).toBe(20);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  });
});

describe("event cleanup", () => {
  it("deletes events older than 30 days and keeps newer ones", async () => {
    const { repo, ws, push, owner } = await workspace();
    await push([collectionChange(ws.id)]);
    repo.backdateEvents(new Date(Date.now() - 31 * 86_400_000).toISOString());
    await push([collectionChange(ws.id, "Recent")]);
    const log = { info: vi.fn(), warn: vi.fn() };
    const stop = scheduleEventCleanup(repo, log);
    await vi.waitFor(() =>
      expect(log.info).toHaveBeenCalledWith({ deleted: 1 }, "cleaned up old sync events"),
    );
    stop();
    const res = await owner.gql(`query($id: ID!) { workspace(id: $id) { activity { summary } } }`, {
      id: ws.id,
    });
    expect((res.data?.workspace as { activity: unknown[] }).activity).toHaveLength(1);
  });
});
