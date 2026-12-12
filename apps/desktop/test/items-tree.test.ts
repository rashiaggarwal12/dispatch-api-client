import { describe, expect, it } from "vitest";
import { newId, newRequestDef, type Item } from "@dispatch/shared";
import { openLocalStore, type LocalStore } from "../src/main/store";

function child(
  store: LocalStore,
  parentId: string,
  kind: "folder" | "request",
  name: string,
): Item {
  return store.items.save({
    id: newId(),
    workspaceId: null,
    parentId,
    kind,
    name,
    sortOrder: store.items.nextSortOrder(parentId),
    ...(kind === "request" ? { request: newRequestDef() } : {}),
    version: 0,
    updatedAt: "",
    deleted: false,
  });
}

const names = (items: Item[]) => items.map((i) => i.name);

describe("ItemsRepo tree operations", () => {
  it("moves within a parent and across parents with fractional sort orders", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const a = child(store, c.id, "request", "a");
    const b = child(store, c.id, "request", "b");
    const f = child(store, c.id, "folder", "f");

    store.items.move({ id: f.id, parentId: c.id, beforeId: a.id });
    expect(names(store.items.children(c.id))).toEqual(["f", "a", "b"]);

    store.items.move({ id: a.id, parentId: f.id, beforeId: null });
    expect(names(store.items.children(c.id))).toEqual(["f", "b"]);
    expect(names(store.items.children(f.id))).toEqual(["a"]);

    store.items.move({ id: b.id, parentId: c.id, beforeId: null });
    expect(names(store.items.children(c.id))).toEqual(["f", "b"]);
  });

  it("refuses to move an item into itself or its descendants", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const f = child(store, c.id, "folder", "f");
    const g = child(store, f.id, "folder", "g");
    expect(() => store.items.move({ id: f.id, parentId: g.id, beforeId: null })).toThrow(/itself/);
    expect(() => store.items.move({ id: f.id, parentId: f.id, beforeId: null })).toThrow(/itself/);
    expect(() => store.items.move({ id: newId(), parentId: c.id, beforeId: null })).toThrow();
  });

  it("rebalances when neighbours get too close", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const a = child(store, c.id, "request", "a");
    const b = child(store, c.id, "request", "b");
    store.items.save({ ...store.items.get(b.id)!, sortOrder: a.sortOrder + 1e-12 });
    const x = child(store, c.id, "request", "x");
    store.items.move({ id: x.id, parentId: c.id, beforeId: b.id });
    expect(names(store.items.children(c.id))).toEqual(["a", "x", "b"]);
    const orders = store.items.children(c.id).map((i) => i.sortOrder);
    expect(orders[1]! - orders[0]!).toBeGreaterThan(0.1);
  });

  it("deletes a subtree as tombstones", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const f = child(store, c.id, "folder", "f");
    const r = child(store, f.id, "request", "r");
    expect(store.items.delete(f.id)).toBe(2);
    expect(names(store.items.list())).toEqual(["C"]);
    expect(store.items.get(r.id)?.deleted).toBe(true);
    expect(store.items.delete(f.id)).toBe(0);
  });

  it("duplicates a subtree with fresh ids right after the original", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const f = child(store, c.id, "folder", "f");
    child(store, f.id, "request", "r");
    const last = child(store, c.id, "request", "last");
    const copy = store.items.duplicate(f.id);
    expect(copy.name).toBe("f copy");
    expect(names(store.items.children(c.id))).toEqual(["f", "f copy", "last"]);
    const copied = store.items.children(copy.id);
    expect(names(copied)).toEqual(["r"]);
    expect(copied[0]!.id).not.toBe(store.items.children(f.id)[0]!.id);
    expect(last.sortOrder).toBeGreaterThan(copy.sortOrder);
    expect(() => store.items.duplicate(newId())).toThrow();
  });

  it("finds the collection of a nested item and imports trees at the end", async () => {
    const store = await openLocalStore(null);
    const c = store.items.createCollection("C");
    const f = child(store, c.id, "folder", "f");
    const r = child(store, f.id, "request", "r");
    expect(store.items.collectionOf(r.id)?.id).toBe(c.id);
    expect(store.items.collectionOf(newId())).toBeUndefined();

    const rootId = newId();
    const imported = store.items.importTree([
      { ...c, id: rootId, name: "Imported", sortOrder: 0 },
      { ...store.items.get(r.id)!, id: newId(), parentId: rootId },
    ]);
    expect(names(store.items.children(null))).toEqual(["C", "Imported"]);
    expect(store.items.subtree(imported.id)).toHaveLength(2);
    expect(() => store.items.importTree([])).toThrow(/no collection/);
  });
});
