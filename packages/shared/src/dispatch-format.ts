import { z } from "zod";
import { newId } from "./factories.js";
import { ImportError, type ImportResult } from "./postman.js";
import { ItemSchema, type Item } from "./schemas.js";

export const DISPATCH_FORMAT_VERSION = 1;

const DispatchExportSchema = z.object({
  dispatchVersion: z.literal(DISPATCH_FORMAT_VERSION),
  exportedAt: z.string(),
  items: z.array(ItemSchema).min(1),
});
export type DispatchExport = z.infer<typeof DispatchExportSchema>;

/** Export a collection and its descendants in Dispatch's own versioned format. */
export function exportDispatch(collectionId: string, all: Item[]): DispatchExport {
  const live = all.filter((i) => !i.deleted);
  const collection = live.find((i) => i.id === collectionId && i.kind === "collection");
  if (!collection) throw new ImportError("Collection not found.");
  const out: Item[] = [];
  const add = (item: Item): void => {
    // Local copies only: sync state isn't part of an export.
    out.push({ ...item, workspaceId: null, version: 0 });
    live
      .filter((i) => i.parentId === item.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .forEach(add);
  };
  add(collection);
  return {
    dispatchVersion: DISPATCH_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    items: out,
  };
}

export function isDispatchExport(input: unknown): boolean {
  return typeof input === "object" && input !== null && "dispatchVersion" in input;
}

/** Import a Dispatch export. Every item gets a fresh id so it never clashes with existing ones. */
export function importDispatch(input: unknown): ImportResult {
  const parsed = DispatchExportSchema.safeParse(input);
  if (!parsed.success) {
    const version = (input as { dispatchVersion?: unknown } | null)?.dispatchVersion;
    throw new ImportError(
      typeof version === "number" && version !== DISPATCH_FORMAT_VERSION
        ? `This file uses Dispatch format version ${version}, which this app can't read.`
        : "This isn't a valid Dispatch export.",
    );
  }
  const items = parsed.data.items;
  const roots = items.filter((i) => i.kind === "collection" && i.parentId === null);
  if (roots.length !== 1)
    throw new ImportError("A Dispatch export must contain exactly one collection.");
  const ids = new Map(items.map((i) => [i.id, newId()]));
  const now = new Date().toISOString();
  const out = items.map((i): Item => {
    const parentId = i.parentId === null ? null : ids.get(i.parentId);
    if (parentId === undefined)
      throw new ImportError(`"${i.name}" points to a parent that isn't in the file.`);
    return {
      ...i,
      id: ids.get(i.id) as string,
      parentId,
      workspaceId: null,
      version: 0,
      updatedAt: now,
      deleted: false,
    };
  });
  return {
    items: out,
    report: {
      collectionName: (roots[0] as Item).name,
      requests: out.filter((i) => i.kind === "request").length,
      folders: out.filter((i) => i.kind === "folder").length,
      skipped: [],
    },
  };
}
