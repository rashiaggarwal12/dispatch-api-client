import { describe, expect, it } from "vitest";
import {
  bodyLinesForDiff,
  collapseUnchanged,
  diffHeaders,
  diffLines,
  diffStats,
  type DiffLine,
} from "../src/index.js";

const sides = (lines: DiffLine[]): { before: string[]; after: string[] } => ({
  before: lines.filter((l) => l.type !== "add").map((l) => l.text),
  after: lines.filter((l) => l.type !== "remove").map((l) => l.text),
});

/** Fewest insertions plus deletions, by the textbook LCS table. */
function editDistance(a: string[], b: string[]): number {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    }
  }
  return a.length + b.length - 2 * t[0]![0]!;
}

/** A small deterministic generator, so a failure can be reproduced. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return s / 2 ** 31;
  };
}

describe("diffLines", () => {
  it("marks added, removed and unchanged lines with their line numbers", () => {
    expect(diffLines(["a", "b", "c"], ["a", "x", "c", "d"])).toEqual([
      { type: "equal", text: "a", oldNo: 1, newNo: 1 },
      { type: "remove", text: "b", oldNo: 2 },
      { type: "add", text: "x", newNo: 2 },
      { type: "equal", text: "c", oldNo: 3, newNo: 3 },
      { type: "add", text: "d", newNo: 4 },
    ]);
  });

  it("handles empty and identical inputs", () => {
    expect(diffLines([], [])).toEqual([]);
    expect(diffLines([], ["a"])).toEqual([{ type: "add", text: "a", newNo: 1 }]);
    expect(diffLines(["a"], [])).toEqual([{ type: "remove", text: "a", oldNo: 1 }]);
    expect(diffStats(diffLines(["a", "b"], ["a", "b"])!)).toEqual({ added: 0, removed: 0 });
  });

  it("finds a shortest edit script that rebuilds both sides", () => {
    const next = rng(42);
    for (let round = 0; round < 500; round++) {
      const make = (): string[] =>
        Array.from({ length: Math.floor(next() * 12) }, () => "abcd"[Math.floor(next() * 4)]!);
      const a = make();
      const b = make();
      const lines = diffLines(a, b)!;
      expect(sides(lines)).toEqual({ before: a, after: b });
      const { added, removed } = diffStats(lines);
      expect(added + removed).toBe(editDistance(a, b));
    }
  });

  it("gives up when the sides are too different, but not for long shared runs", () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
    expect(diffLines(a, b, 20)).toBeNull();
    expect(diffLines(a, b, 100)).toHaveLength(100);
    // 100,000 shared lines around one change is cheap: the common ends are trimmed first.
    const big = Array.from({ length: 50_000 }, (_, i) => `line ${i}`);
    const lines = diffLines([...big, "old", ...big], [...big, "new", ...big], 4)!;
    expect(diffStats(lines)).toEqual({ added: 1, removed: 1 });
  });
});

describe("collapseUnchanged", () => {
  it("keeps context around changes and folds long unchanged runs", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`);
    const after = [...before];
    after[10] = "changed";
    const out = collapseUnchanged(diffLines(before, after)!, 2);
    expect(out.map((l) => (l.type === "skip" ? `skip ${l.count}` : l.text))).toEqual([
      "skip 8",
      "l8",
      "l9",
      "l10",
      "changed",
      "l11",
      "l12",
      "skip 7",
    ]);
    const first = out[0];
    expect(first?.type === "skip" && first.lines.map((l) => l.text)).toEqual(before.slice(0, 8));
  });

  it("doesn't fold a single unchanged line, and shows unchanged input as one skip", () => {
    const out = collapseUnchanged(diffLines(["a", "x", "b", "y", "c"], ["a", "b", "c"])!, 0);
    expect(out.map((l) => l.type)).toEqual(["equal", "remove", "equal", "remove", "equal"]);
    expect(collapseUnchanged(diffLines(["a", "b"], ["a", "b"])!)).toEqual([
      { type: "skip", count: 2, lines: expect.any(Array) },
    ]);
  });
});

describe("bodyLinesForDiff", () => {
  it("pretty-prints JSON, optionally with sorted keys at every level", () => {
    const text = '{"b":1,"a":{"d":[{"z":1,"y":2}],"c":null}}';
    expect(bodyLinesForDiff(text, { json: true, sortKeys: false })[1]).toBe('  "b": 1,');
    expect(bodyLinesForDiff(text, { json: true, sortKeys: true }).join("\n")).toBe(
      JSON.stringify({ a: { c: null, d: [{ y: 2, z: 1 }] }, b: 1 }, null, 2),
    );
    // Same data in another order and format: no difference once sorted.
    const other = '{\n"a": {"c": null, "d": [{"y": 2, "z": 1}]},\n"b": 1}';
    const opts = { json: true, sortKeys: true };
    expect(bodyLinesForDiff(other, opts)).toEqual(bodyLinesForDiff(text, opts));
  });

  it("splits text and invalid JSON on any line ending", () => {
    expect(bodyLinesForDiff("a\r\nb\rc\nd", { json: false, sortKeys: true })).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(bodyLinesForDiff("{oops\nx", { json: true, sortKeys: true })).toEqual(["{oops", "x"]);
    expect(bodyLinesForDiff("", { json: false, sortKeys: false })).toEqual([]);
  });
});

describe("diffHeaders", () => {
  const before: [string, string][] = [
    ["Content-Type", "application/json"],
    ["Set-Cookie", "a=1"],
    ["Set-Cookie", "b=2"],
    ["X-Old", "1"],
    ["Date", "Mon"],
    ["Cache-Control", "no-store"],
  ];
  const after: [string, string][] = [
    ["content-type", "application/json"],
    ["set-cookie", "a=1"],
    ["X-New", "2"],
    ["Date", "Tue"],
    ["Cache-Control", "max-age=60"],
  ];

  it("lists added, removed and changed headers by case-insensitive name", () => {
    expect(diffHeaders(before, after)).toEqual([
      { name: "Cache-Control", before: "no-store", after: "max-age=60" },
      { name: "Date", before: "Mon", after: "Tue" },
      { name: "set-cookie", before: "a=1, b=2", after: "a=1" },
      { name: "X-New", after: "2" },
      { name: "X-Old", before: "1" },
    ]);
  });

  it("can leave out headers that change on every response", () => {
    const names = diffHeaders(before, after, { ignoreVolatile: true }).map((c) => c.name);
    expect(names).not.toContain("Date");
    expect(names).toContain("Cache-Control");
    expect(diffHeaders(after, after)).toEqual([]);
  });
});
