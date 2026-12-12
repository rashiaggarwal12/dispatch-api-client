import { afterEach, describe, expect, it, vi } from "vitest";
import { newId, type Item } from "@dispatch/shared";
import type { ConflictCopy, SyncStatus } from "../src/common/cloud";
import {
  CONFLICT_SUFFIX,
  OfflineError,
  RECOVERED_COLLECTION,
  retryDelay,
  SyncEngine,
  type SyncApi,
  type SyncTarget,
} from "../src/main/sync/engine";
import type { LocalStore } from "../src/main/store";
import { FakeServer, openStore, seedCollection } from "./sync-helpers";

type Client = {
  store: LocalStore;
  engine: SyncEngine;
  statuses: SyncStatus[];
  conflicts: ConflictCopy[];
  remote: string[][];
};

async function client(api: SyncApi | null, targets: SyncTarget[]): Promise<Client> {
  const store = await openStore();
  const statuses: SyncStatus[] = [];
  const conflicts: ConflictCopy[] = [];
  const remote: string[][] = [];
  const engine = new SyncEngine({
    store,
    api: () => api,
    workspaces: () => targets,
    onStatus: (s) => statuses.push(s),
    onConflicts: (c) => conflicts.push(...c),
    onRemoteChanges: (ids) => remote.push(ids),
  });
  return { store, engine, statuses, conflicts, remote };
}

/** Two users in one workspace, each with their own device. */
async function team() {
  const server = new FakeServer();
  const riya = server.user("riya@x.test");
  const sam = server.user("sam@x.test");
  const ws = await server.workspace(riya);
  await server.addMember(ws, sam.id, sam.email, "editor");
  const target: SyncTarget = { id: ws, name: "Team", role: "editor" };
  const a = await client(server.api(riya), [target]);
  const b = await client(server.api(sam), [target]);
  return { server, riya, sam, ws, a, b };
}

function rename(store: LocalStore, id: string, name: string): Item {
  const item = store.items.get(id) as Item;
  return store.items.save({ ...item, name });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SyncEngine", () => {
  it("pulls before it pushes", async () => {
    const { server, ws, a } = await team();
    seedCollection(a.store, ws);
    await a.engine.syncNow();
    expect(server.log).toEqual([`pull:${ws}`, `push:${ws}`]);
  });

  it("pushes new rows, parents first, and marks them clean at the server's version", async () => {
    const { server, ws, a } = await team();
    const { collection, request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    expect(server.pushes[0]?.changes.map((c) => [c.id, c.baseVersion])).toEqual([
      [collection.id, 0],
      [request.id, 0],
    ]);
    expect(a.store.items.get(request.id)?.version).toBe(1);
    expect(a.engine.local.pendingCount([ws])).toBe(0);
    expect(a.statuses.at(-1)).toMatchObject({ state: "synced", pending: 0 });

    // Nothing dirty: a second sync pushes nothing.
    await a.engine.syncNow();
    expect(server.pushes).toHaveLength(1);
  });

  it("brings one device's changes to another", async () => {
    const { ws, a, b } = await team();
    const { request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.store.items.get(request.id)).toMatchObject({ name: "List users", version: 1 });
    expect(b.remote).toEqual([[ws]]);

    rename(b.store, request.id, "List all users");
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(a.store.items.get(request.id)).toMatchObject({ name: "List all users", version: 2 });

    a.store.items.delete(request.id);
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.store.items.get(request.id)?.deleted).toBe(true);
  });

  it("never sends secret values, and keeps them on the device through pulls", async () => {
    const { server, riya, ws, a, b } = await team();
    const env = a.store.environments.create("Staging", ws);
    const tokenVar = {
      id: newId(),
      key: "token",
      value: "sk_live_SECRET",
      enabled: true,
      secret: true,
    };
    a.store.environments.save({
      ...env,
      variables: [
        {
          id: newId(),
          key: "baseUrl",
          value: "https://staging.test",
          enabled: true,
          secret: false,
        },
        tokenVar,
      ],
    });
    await a.engine.syncNow();
    expect(JSON.stringify(server.pushes)).not.toContain("sk_live_SECRET");
    expect(await server.dump(ws, riya)).not.toContain("sk_live_SECRET");

    // The other device gets the variable with an empty value.
    await b.engine.syncNow();
    expect(b.store.environments.get(env.id)?.variables[1]).toMatchObject({
      key: "token",
      value: "",
      secret: true,
    });

    // A teammate renames the environment; this device keeps its secret value.
    const remoteCopy = b.store.environments.get(env.id);
    b.store.environments.save({ ...remoteCopy!, name: "Staging EU" });
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(a.store.environments.get(env.id)).toMatchObject({ name: "Staging EU" });
    expect(a.store.environments.get(env.id)?.variables[1]?.value).toBe("sk_live_SECRET");
  });

  it("doesn't overwrite unpushed local edits when pulling", async () => {
    const { server, ws, a, b } = await team();
    const { request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    await b.engine.syncNow();
    rename(b.store, request.id, "Remote name");
    await b.engine.syncNow();

    // a edits, then syncs: the pull (which runs first) leaves the edit alone…
    rename(a.store, request.id, "Local name");
    let nameAtPush = "";
    server.beforePush = () => {
      server.beforePush = null;
      nameAtPush = a.store.items.get(request.id)?.name ?? "";
    };
    await a.engine.syncNow();
    expect(nameAtPush).toBe("Local name");
    // …and settles at push time as a conflict: server wins, a's edit becomes a copy.
    expect(a.store.items.get(request.id)?.name).toBe("Remote name");
    const copy = a.store.items.list().find((i) => i.name === `Local name${CONFLICT_SUFFIX}`);
    expect(copy).toMatchObject({ parentId: request.parentId, workspaceId: ws });
  });

  it("keeps the local version as a conflict copy, and pushes the copy", async () => {
    const { server, sam, ws, a, b } = await team();
    const { collection, request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    await b.engine.syncNow();

    rename(a.store, request.id, "Mine");
    rename(b.store, request.id, "Theirs");
    await b.engine.syncNow();
    await a.engine.syncNow();

    expect(a.store.items.get(request.id)).toMatchObject({ name: "Theirs", version: 2 });
    const copy = a.store.items.children(collection.id).find((i) => i.id !== request.id);
    expect(copy).toMatchObject({ name: `Mine${CONFLICT_SUFFIX}`, kind: "request" });
    expect(copy?.request?.url).toBe("https://api.example.test/users");
    expect(a.conflicts).toEqual([
      { entity: "item", name: "Mine", copyName: `Mine${CONFLICT_SUFFIX}` },
    ]);
    expect(a.engine.local.pendingCount([ws])).toBe(0);

    // The copy reached the server and the other device.
    expect(await server.dump(ws, sam)).toContain(`Mine${CONFLICT_SUFFIX}`);
    await b.engine.syncNow();
    expect(b.store.items.list().some((i) => i.name === `Mine${CONFLICT_SUFFIX}`)).toBe(true);
  });

  it("makes no copy when both sides made the same change", async () => {
    const { ws, a, b } = await team();
    const { request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    await b.engine.syncNow();
    rename(a.store, request.id, "Same");
    rename(b.store, request.id, "Same");
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(a.conflicts).toEqual([]);
    expect(a.store.items.list().filter((i) => i.name.includes("conflict"))).toEqual([]);
  });

  it("puts a copy whose folder was deleted remotely into a Conflict copies collection", async () => {
    const { ws, a, b } = await team();
    const { collection, request } = seedCollection(a.store, ws);
    await a.engine.syncNow();
    await b.engine.syncNow();
    b.store.items.delete(collection.id);
    await b.engine.syncNow();

    rename(a.store, request.id, "Still needed");
    await a.engine.syncNow();
    const recovered = a.store.items.children(null, ws).find((c) => c.name === RECOVERED_COLLECTION);
    expect(recovered).toBeDefined();
    expect(a.store.items.children(recovered!.id).map((i) => i.name)).toEqual([
      `Still needed${CONFLICT_SUFFIX}`,
    ]);
  });

  it("copies a conflicting environment with its secret values", async () => {
    const { ws, a, b } = await team();
    const env = a.store.environments.create("Prod", ws);
    const secret = { id: newId(), key: "token", value: "keep-me", enabled: true, secret: true };
    a.store.environments.save({ ...env, variables: [secret] });
    await a.engine.syncNow();
    await b.engine.syncNow();
    b.store.environments.save({ ...b.store.environments.get(env.id)!, name: "Production" });
    await b.engine.syncNow();
    a.store.environments.save({ ...a.store.environments.get(env.id)!, name: "Prod (mine)" });
    await a.engine.syncNow();
    const copy = a.store.environments
      .list()
      .find((e) => e.name === `Prod (mine)${CONFLICT_SUFFIX}`);
    expect(copy?.variables[0]).toMatchObject({ key: "token", value: "keep-me" });
    expect(a.store.environments.get(env.id)?.name).toBe("Production");
  });

  it("keeps an edit made during a push dirty", async () => {
    const { server, ws, a } = await team();
    const { request } = seedCollection(a.store, ws);
    server.beforePush = () => {
      server.beforePush = null;
      // Make sure the timestamp moves on.
      const later = new Date(Date.now() + 5).toISOString();
      vi.setSystemTime(new Date(later));
      rename(a.store, request.id, "Edited mid-push");
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    await a.engine.syncNow();
    vi.useRealTimers();
    // The edit wasn't marked clean by the first push, so the same sync pushed it again.
    expect(server.pushes.map((p) => p.changes.map((c) => c.data.name))).toEqual([
      ["Users API", "List users"],
      ["Edited mid-push"],
    ]);
    expect(a.store.items.get(request.id)).toMatchObject({ name: "Edited mid-push", version: 2 });
    expect(a.engine.local.pendingCount([ws])).toBe(0);
  });

  it("doesn't send rows that were deleted before they were ever pushed", async () => {
    const { server, ws, a } = await team();
    const { collection } = seedCollection(a.store, ws);
    a.store.items.delete(collection.id);
    expect(a.engine.local.pendingCount([ws])).toBe(0);
    await a.engine.syncNow();
    expect(server.pushes).toEqual([]);
  });

  it("pushes more than 500 changes in batches", async () => {
    const { server, ws, a } = await team();
    a.store.db.transaction(() => {
      for (let i = 0; i < 520; i++) a.store.items.createCollection(`C${i}`, ws);
    });
    await a.engine.syncNow();
    expect(server.pushes.map((p) => p.changes.length)).toEqual([500, 20]);
    expect(a.engine.local.pendingCount([ws])).toBe(0);
  });

  it("doesn't push to workspaces where the user is a viewer", async () => {
    const server = new FakeServer();
    const owner = server.user("o@x.test");
    const viewer = server.user("v@x.test");
    const ws = await server.workspace(owner);
    await server.addMember(ws, viewer.id, viewer.email, "viewer");
    const v = await client(server.api(viewer), [{ id: ws, name: "Team", role: "viewer" }]);
    seedCollection(v.store, ws);
    await v.engine.syncNow();
    expect(server.log).toEqual([`pull:${ws}`]);
  });

  it("reports offline and errors, keeping changes pending", async () => {
    const { server, ws, a } = await team();
    seedCollection(a.store, ws);
    server.fail = new OfflineError();
    await a.engine.syncNow();
    expect(a.statuses.at(-1)).toMatchObject({ state: "offline", pending: 2, message: null });
    server.fail = new Error("The sync server answered 500.");
    await a.engine.syncNow();
    expect(a.statuses.at(-1)).toMatchObject({
      state: "error",
      pending: 2,
      message: "The sync server answered 500.",
    });
    server.fail = null;
    await a.engine.syncNow();
    expect(a.statuses.at(-1)).toMatchObject({ state: "synced", pending: 0 });
  });

  it("retries a failed sync with exponential backoff, up to 5 minutes", async () => {
    expect([1, 2, 3, 4, 6, 7, 20].map(retryDelay)).toEqual([
      5_000, 10_000, 20_000, 40_000, 160_000, 300_000, 300_000,
    ]);
    vi.useFakeTimers();
    const { server, ws, a } = await team();
    seedCollection(a.store, ws);
    server.fail = new OfflineError();
    await a.engine.syncNow();
    expect(server.log).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(server.log).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100); // first retry after 5 s, fails again
    expect(server.log).toHaveLength(2);
    expect(a.statuses.at(-1)?.state).toBe("offline");
    server.fail = null;
    await vi.advanceTimersByTimeAsync(9_900);
    expect(server.log).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100); // second retry, 10 s later
    expect(a.statuses.at(-1)).toMatchObject({ state: "synced", pending: 0 });
    a.engine.stop();
  });

  it("is signed out without an API", async () => {
    const a = await client(null, []);
    await a.engine.syncNow();
    expect(a.statuses.at(-1)?.state).toBe("signed-out");
  });

  it("syncs 2 s after the last local edit", async () => {
    vi.useFakeTimers();
    const { server, ws, a } = await team();
    seedCollection(a.store, ws);
    a.engine.notifyLocalChange();
    vi.advanceTimersByTime(1500);
    a.engine.notifyLocalChange();
    vi.advanceTimersByTime(1500);
    expect(server.log).toEqual([]);
    expect(a.statuses.at(-1)?.pending).toBe(2);
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    await a.engine.syncNow();
    expect(server.log.filter((l) => l.startsWith("push"))).toHaveLength(1);
  });

  it("syncs only the signalled workspace", async () => {
    const server = new FakeServer();
    const u = server.user("u@x.test");
    const one = await server.workspace(u, "One");
    const two = await server.workspace(u, "Two");
    const c = await client(server.api(u), [
      { id: one, name: "One", role: "owner" },
      { id: two, name: "Two", role: "owner" },
    ]);
    await c.engine.syncNow(two);
    expect(server.log).toEqual([`pull:${two}`]);
    server.log.length = 0;
    await c.engine.syncNow();
    expect(server.log).toEqual([`pull:${one}`, `pull:${two}`]);
  });

  it("folds calls made during a sync into one more run", async () => {
    const { server, ws, a } = await team();
    seedCollection(a.store, ws);
    const first = a.engine.syncNow();
    const second = a.engine.syncNow();
    const third = a.engine.syncNow();
    await Promise.all([first, second, third]);
    // One run, then one more for the calls that came in during it.
    expect(server.log.filter((l) => l.startsWith("pull"))).toHaveLength(2);
  });
});
