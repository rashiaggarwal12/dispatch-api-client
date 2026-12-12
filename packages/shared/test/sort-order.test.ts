import { describe, expect, it } from "vitest";
import { needsRebalance, rebalance, sortOrderBetween } from "../src/index.js";

describe("fractional sort order", () => {
  it("places items between, before and after neighbours", () => {
    expect(sortOrderBetween(undefined, undefined)).toBe(1);
    expect(sortOrderBetween(3, undefined)).toBe(4);
    expect(sortOrderBetween(undefined, 3)).toBe(2);
    expect(sortOrderBetween(1, 2)).toBe(1.5);
  });
  it("keeps splitting until a rebalance is needed", () => {
    let lo = 1;
    const hi = 2;
    let steps = 0;
    while (!needsRebalance(lo, hi)) {
      lo = sortOrderBetween(lo, hi);
      steps++;
    }
    expect(steps).toBeGreaterThan(20);
    expect(needsRebalance(undefined, 1)).toBe(false);
    expect(needsRebalance(1, undefined)).toBe(false);
  });
  it("rebalances to evenly spaced values", () => {
    expect(rebalance([{ id: "a" }, { id: "b" }])).toEqual([
      { id: "a", sortOrder: 1 },
      { id: "b", sortOrder: 2 },
    ]);
  });
});
