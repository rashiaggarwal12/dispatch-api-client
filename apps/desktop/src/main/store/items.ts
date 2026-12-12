import { ItemSchema, newId, type Item } from "@dispatch/shared";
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

  /** Insert or update an item and mark it as needing a push. */
  save(input: Item): Item {
    const item = ItemSchema.parse({ ...input, updatedAt: new Date().toISOString() });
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

  /** Create a collection at the end of the list. */
  createCollection(name: string): Item {
    const last = this.db.get<{ m: number | null }>(
      "SELECT MAX(sort_order) AS m FROM items WHERE parent_id IS NULL AND deleted = 0",
    );
    return this.save({
      id: newId(),
      workspaceId: null,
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

  /** The next sort order for a new child at the end of `parentId`. */
  nextSortOrder(parentId: string): number {
    const last = this.db.get<{ m: number | null }>(
      "SELECT MAX(sort_order) AS m FROM items WHERE parent_id = ? AND deleted = 0",
      [parentId],
    );
    return (last?.m ?? 0) + 1;
  }
}
