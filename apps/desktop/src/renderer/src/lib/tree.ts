import type { Item } from "@dispatch/shared";

export type DropSpot = { targetId: string; where: "before" | "after" | "inside" };

/** Where an item would land: its new parent and the sibling it goes before. */
export function dropTarget(
  items: Item[],
  dragged: Item,
  spot: DropSpot,
): { parentId: string | null; beforeId: string | null } | null {
  const target = items.find((i) => i.id === spot.targetId);
  if (!target || target.id === dragged.id) return null;
  let parentId: string | null;
  let beforeId: string | null;
  if (spot.where === "inside") {
    if (target.kind === "request") return null;
    parentId = target.id;
    beforeId = null;
  } else {
    parentId = target.parentId;
    if (spot.where === "before") beforeId = target.id;
    else {
      const siblings = items
        .filter((i) => i.parentId === target.parentId)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      beforeId = siblings[siblings.findIndex((s) => s.id === target.id) + 1]?.id ?? null;
    }
  }
  // Collections stay at the top level and everything else stays inside one.
  if ((dragged.kind === "collection") !== (parentId === null)) return null;
  // Never into itself or its own descendants.
  const byId = new Map(items.map((i) => [i.id, i]));
  for (let p = parentId; p; p = byId.get(p)?.parentId ?? null) {
    if (p === dragged.id) return null;
  }
  return { parentId, beforeId };
}
