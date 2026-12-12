import { describe, expect, it } from "vitest";
import { newId } from "@dispatch/shared";
import { openLocalStore } from "../src/main/store";

const WS = newId();

describe("workspace scoping in the local store", () => {
  it("keeps each workspace's collection order separate", async () => {
    const store = await openLocalStore(null);
    const p1 = store.items.createCollection("Personal 1");
    const w1 = store.items.createCollection("Team 1", WS);
    const w2 = store.items.createCollection("Team 2", WS);
    expect(store.items.children(null).map((c) => c.id)).toEqual([p1.id]);
    expect(store.items.children(null, WS).map((c) => c.id)).toEqual([w1.id, w2.id]);
    store.items.move({ id: w2.id, parentId: null, beforeId: w1.id });
    expect(store.items.children(null, WS).map((c) => c.name)).toEqual(["Team 2", "Team 1"]);
  });

  it("moves a Personal collection and its contents into a workspace, as new rows", async () => {
    const store = await openLocalStore(null);
    const col = store.items.createCollection("API");
    const folder = store.items.save({
      id: newId(),
      workspaceId: null,
      parentId: col.id,
      kind: "folder",
      name: "Admin",
      sortOrder: 1,
      version: 3,
      updatedAt: new Date().toISOString(),
      deleted: false,
    });
    store.items.moveToWorkspace(col.id, WS);
    expect(store.items.get(col.id)).toMatchObject({ workspaceId: WS, version: 0 });
    expect(store.items.get(folder.id)).toMatchObject({ workspaceId: WS, version: 0 });
    expect(() => store.items.moveToWorkspace(col.id, newId())).toThrow(/Only Personal/);
    expect(() => store.items.moveToWorkspace(folder.id, WS)).toThrow(/Only a collection/);
  });

  it("refuses to drag items between workspaces", async () => {
    const store = await openLocalStore(null);
    const personal = store.items.createCollection("Mine");
    const shared = store.items.createCollection("Ours", WS);
    const req = store.items.save({
      id: newId(),
      workspaceId: null,
      parentId: personal.id,
      kind: "folder",
      name: "F",
      sortOrder: 1,
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    });
    expect(() => store.items.move({ id: req.id, parentId: shared.id, beforeId: null })).toThrow(
      /between workspaces/,
    );
  });

  it("remembers the active environment per workspace", async () => {
    const store = await openLocalStore(null);
    const personalEnv = store.environments.create("Local");
    const teamEnv = store.environments.create("Staging", WS);
    store.environments.setActiveId(personalEnv.id);
    store.environments.scope = WS;
    expect(store.environments.getActiveId()).toBeNull();
    expect(() => store.environments.setActiveId(personalEnv.id)).toThrow(/another workspace/);
    store.environments.setActiveId(teamEnv.id);
    store.environments.scope = null;
    expect(store.environments.getActiveId()).toBe(personalEnv.id);
  });
});
