/**
 * Fractional indexing for cheap reordering: a moved item gets a sort order between its new
 * neighbours, so only that one row changes.
 */
export function sortOrderBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return (after as number) - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/** True when two neighbours are so close that floats can't split them reliably any more. */
export function needsRebalance(before: number | undefined, after: number | undefined): boolean {
  if (before === undefined || after === undefined) return false;
  return Math.abs(after - before) < 1e-9;
}

/** New evenly spaced sort orders (1, 2, 3, …) for a list, in its current order. */
export function rebalance<T extends { id: string }>(
  ordered: T[],
): { id: string; sortOrder: number }[] {
  return ordered.map((item, i) => ({ id: item.id, sortOrder: i + 1 }));
}
