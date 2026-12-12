import {
  ItemSchema,
  needsRebalance,
  newId,
  rebalance,
  sortOrderBetween,
  type Item,
} from "@dispatch/shared";
import type { LocalDb } from "./db";

type ItemRow = {
  id: string;
  workspace_id: string | null;
  parent_id: string | null;
  kind: string;
  name: string;
  sort_order: number;
  data: string;
  version: number;
  updated_at: string;
  deleted: number;
};

/** The parts of an item kept in the `data` JSON column. */
type ItemData = Pick<Item, "request" | "auth" | "variables" | "description">;

function fromRow(row: ItemRow): Item {
  const data = JSON.parse(row.data) as ItemData;
  return ItemSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    parentId: row.parent_id,
    kind: row.kind,
    name: row.name,
    sortOrder: row.sort_order,
    ...data,
    version: row.version,
    updatedAt: row.updated_at,
    deleted: row.deleted === 1,
  });
}

/** Collections, folders and requests, all in one tree table. */
export class ItemsRepo {
  constructor(private readonly db: LocalDb) {}

  /** Every item that isn't deleted, ordered for display. */
  list(): Item[] {
    return this.db
      .all<ItemRow>("SELECT * FROM items WHERE deleted = 0 ORDER BY sort_order, name")
      .map(fromRow);
  }

  get(id: string): Item | undefined {
    const row = this.db.get<ItemRow>("SELECT * FROM items WHERE id = ?", [id]);
    return row ? fromRow(row) : undefined;
  }

  /**
   * Insert or update an item and mark it as needing a push. A folder or request always belongs
   * to the same workspace as its parent.
   */
  save(input: Item): Item {
    let item = ItemSchema.parse({ ...input, updatedAt: new Date().toISOString() });
    if (item.kind === "collection" ? item.parentId !== null : item.parentId === null) {
      throw new Error(
        item.kind === "collection"
          ? "A collection can't have a parent."
          : "This item needs a parent.",
      );
    }
    if (item.parentId !== null) {
      const parent = this.get(item.parentId);
      if (!parent || parent.deleted || parent.kind === "request") {
        throw new Error("The parent must be an existing collection or folder.");
      }
      item = { ...item, workspaceId: parent.workspaceId };
    }
    const data: ItemData = {
      ...(item.request ? { request: item.request } : {}),
      ...(item.auth ? { auth: item.auth } : {}),
      ...(item.variables ? { variables: item.variables } : {}),
      ...(item.description !== undefined ? { description: item.description } : {}),
    };
    this.db.run(
      `INSERT INTO items (id, workspace_id, parent_id, kind, name, sort_order, data, version, updated_at, deleted, dirty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         workspace_id = excluded.workspace_id, parent_id = excluded.parent_id, kind = excluded.kind,
         name = excluded.name, sort_order = excluded.sort_order, data = excluded.data,
         updated_at = excluded.updated_at, deleted = excluded.deleted, dirty = 1`,
      [
        item.id,
        item.workspaceId,
        item.parentId,
        item.kind,
        item.name,
        item.sortOrder,
        JSON.stringify(data),
        item.version,
        item.updatedAt,
        item.deleted ? 1 : 0,
      ],
    );
    return item;
  }

  /** Create a collection at the end of a workspace's list (null = Personal). */
  createCollection(name: string, workspaceId: string | null = null): Item {
    const last = this.db.get<{ m: number | null }>(
      "SELECT MAX(sort_order) AS m FROM items WHERE parent_id IS NULL AND workspace_id IS ? AND deleted = 0",
      [workspaceId],
    );
    return this.save({
      id: newId(),
      workspaceId,
      parentId: null,
      kind: "collection",
      name,
      sortOrder: (last?.m ?? 0) + 1,
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    });
  }

  /** Auth of an item's folders and collection, nearest first (for `inherit`). */
  parentAuths(itemId: string): (Item["auth"] | undefined)[] {
    const out: (Item["auth"] | undefined)[] = [];
    const seen = new Set<string>([itemId]);
    let parentId = this.get(itemId)?.parentId ?? null;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = this.get(parentId);
      if (!parent) break;
      out.push(parent.auth);
      parentId = parent.parentId;
    }
    return out;
  }

  /**
   * Live children of `parentId` in display order. For `null` these are the collections of
   * `workspaceId` (null = Personal, the ones that only live on this device).
   */
  children(parentId: string | null, workspaceId: string | null = null): Item[] {
    const rows =
      parentId === null
        ? this.db.all<ItemRow>(
            "SELECT * FROM items WHERE parent_id IS NULL AND workspace_id IS ? AND deleted = 0 ORDER BY sort_order, name",
            [workspaceId],
          )
        : this.db.all<ItemRow>(
            "SELECT * FROM items WHERE parent_id = ? AND deleted = 0 ORDER BY sort_order, name",
            [parentId],
          );
    return rows.map(fromRow);
  }

  /** An item and everything under it, parents before children. */
  subtree(id: string): Item[] {
    const root = this.get(id);
    if (!root || root.deleted) return [];
    const out: Item[] = [root];
    for (let i = 0; i < out.length; i++) {
      const node = out[i] as Item;
      if (node.kind !== "request") out.push(...this.children(node.id));
    }
    return out;
  }

  /** The collection an item belongs to (itself for a collection). */
  collectionOf(id: string): Item | undefined {
    const seen = new Set<string>();
    let item = this.get(id);
    while (item && item.parentId !== null && !seen.has(item.id)) {
      seen.add(item.id);
      item = this.get(item.parentId);
    }
    return item?.kind === "collection" ? item : undefined;
  }

  /**
   * Move an item under `parentId`, placed before `beforeId` (or at the end). Sort orders are
   * fractional, so only the moved item changes unless the gap has become too small.
   */
  move(input: { id: string; parentId: string | null; beforeId: string | null }): Item {
    return this.db.transaction(() => {
      const item = this.get(input.id);
      if (!item || item.deleted) throw new Error("That item doesn't exist.");
      if (input.parentId !== null && this.subtree(item.id).some((i) => i.id === input.parentId)) {
        throw new Error("An item can't be moved into itself.");
      }
      if (input.parentId === null && item.kind !== "collection") {
        throw new Error("Only collections can be at the top level.");
      }
      if (input.parentId !== null && this.get(input.parentId)?.workspaceId !== item.workspaceId) {
        throw new Error("Items can't be dragged between workspaces. Use Move to workspace.");
      }
      const scope = item.workspaceId;
      let siblings = this.children(input.parentId, scope).filter((s) => s.id !== item.id);
      let index = input.beforeId ? siblings.findIndex((s) => s.id === input.beforeId) : -1;
      if (index < 0) index = siblings.length;
      let before = siblings[index - 1]?.sortOrder;
      let after = siblings[index]?.sortOrder;
      if (needsRebalance(before, after)) {
        const byId = new Map(siblings.map((s) => [s.id, s]));
        for (const r of rebalance(siblings)) {
          this.save({ ...(byId.get(r.id) as Item), sortOrder: r.sortOrder });
        }
        siblings = this.children(input.parentId, scope).filter((s) => s.id !== item.id);
        before = siblings[index - 1]?.sortOrder;
        after = siblings[index]?.sortOrder;
      }
      return this.save({
        ...item,
        parentId: input.parentId,
        sortOrder: sortOrderBetween(before, after),
      });
    });
  }

  /** Delete an item and everything under it. Rows stay as tombstones for sync. */
  delete(id: string): number {
    return this.db.transaction(() => {
      const nodes = this.subtree(id);
      for (const node of nodes.reverse()) this.save({ ...node, deleted: true });
      return nodes.length;
    });
  }

  /** Copy an item and everything under it, placed right after the original. */
  duplicate(id: string): Item {
    return this.db.transaction(() => {
      const nodes = this.subtree(id);
      const root = nodes[0];
      if (!root) throw new Error("That item doesn't exist.");
      const ids = new Map(nodes.map((n) => [n.id, newId()]));
      const siblings = this.children(root.parentId, root.workspaceId);
      const next = siblings[siblings.findIndex((s) => s.id === root.id) + 1];
      for (const node of nodes) {
        const isRoot = node.id === root.id;
        this.save({
          ...structuredClone(node),
          id: ids.get(node.id) as string,
          parentId: isRoot ? node.parentId : (ids.get(node.parentId as string) as string),
          name: isRoot ? `${node.name} copy`.slice(0, 200) : node.name,
          sortOrder: isRoot ? sortOrderBetween(root.sortOrder, next?.sortOrder) : node.sortOrder,
          version: 0,
          deleted: false,
        });
      }
      return this.get(ids.get(root.id) as string) as Item;
    });
  }

  /**
   * Save a whole imported tree (parents first) at once into a workspace (null = Personal); the
   * collection goes last in the list.
   */
  importTree(items: Item[], workspaceId: string | null = null): Item {
    return this.db.transaction(() => {
      const root = items.find((i) => i.parentId === null);
      if (!root) throw new Error("The import has no collection.");
      const last = this.children(null, workspaceId).at(-1);
      for (const item of items) {
        this.save(
          item.id === root.id
            ? { ...item, workspaceId, sortOrder: (last?.sortOrder ?? 0) + 1 }
            : { ...item, workspaceId },
        );
      }
      return this.get(root.id) as Item;
    });
  }

  /**
   * Move a Personal collection, and everything in it, into a workspace. Every row starts over at
   * version 0, so the next sync uploads it as new.
   */
  moveToWorkspace(collectionId: string, workspaceId: string): Item {
    return this.db.transaction(() => {
      const root = this.get(collectionId);
      if (!root || root.deleted || root.kind !== "collection") {
        throw new Error("Only a collection can be moved to a workspace.");
      }
      if (root.workspaceId !== null) {
        throw new Error("Only Personal collections can be moved to a workspace.");
      }
      const last = this.children(null, workspaceId).at(-1);
      const now = new Date().toISOString();
      for (const node of this.subtree(collectionId)) {
        this.db.run(
          "UPDATE items SET workspace_id = ?, version = 0, dirty = 1, updated_at = ?, sort_order = ? WHERE id = ?",
          [
            workspaceId,
            now,
            node.id === root.id ? (last?.sortOrder ?? 0) + 1 : node.sortOrder,
            node.id,
          ],
        );
      }
      return this.get(collectionId) as Item;
    });
  }

  /** The next sort order for a new child at the end of `parentId`. */
  nextSortOrder(parentId: string): number {
    const last = this.db.get<{ m: number | null }>(
      "SELECT MAX(sort_order) AS m FROM items WHERE parent_id = ? AND deleted = 0",
      [parentId],
    );
    return (last?.m ?? 0) + 1;
  }
}
