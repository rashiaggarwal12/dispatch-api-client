/** A line of a line-by-line diff, with 1-based line numbers on the side(s) it is on. */
export type DiffLine =
  | { type: "equal"; text: string; oldNo: number; newNo: number }
  | { type: "remove"; text: string; oldNo: number }
  | { type: "add"; text: string; newNo: number };

/** Diffs needing more line edits than this are reported as too different to show. */
export const MAX_DIFF_EDITS = 2_000;

/**
 * Myers' O((N+M)·D) diff of two line arrays, after trimming the lines they start and end with.
 * Returns null when the inputs need more than `maxEdits` insertions and deletions.
 */
export function diffLines(
  before: readonly string[],
  after: readonly string[],
  maxEdits = MAX_DIFF_EDITS,
): DiffLine[] | null {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  const middle = myers(before.slice(start, endA), after.slice(start, endB), maxEdits);
  if (middle === null) return null;

  const out: DiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  const equal = (text: string): void => {
    out.push({ type: "equal", text, oldNo: oldNo++, newNo: newNo++ });
  };
  before.slice(0, start).forEach(equal);
  for (const op of middle) {
    if (op.type === "equal") equal(op.text);
    else if (op.type === "remove") out.push({ type: "remove", text: op.text, oldNo: oldNo++ });
    else out.push({ type: "add", text: op.text, newNo: newNo++ });
  }
  before.slice(endA).forEach(equal);
  return out;
}

type Op = { type: "equal" | "remove" | "add"; text: string };

function myers(a: readonly string[], b: readonly string[], maxEdits: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ type: "add", text }));
  if (m === 0) return a.map((text) => ({ type: "remove", text }));
  const max = Math.min(n + m, maxEdits);
  // v[k + offset] is the furthest x reached on diagonal k (x - y = k).
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // Typed arrays read as numbers; the indexes used are always in range.
  const get = (k: number): number => v[offset + k] ?? 0;
  // Before each round d, the slice of v for diagonals -(d+1)..d+1, to walk the path back.
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
      let x = down ? get(k + 1) : get(k - 1) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(a, b, trace);
    }
  }
  return null;
}

function backtrack(a: readonly string[], b: readonly string[], trace: Int32Array[]): Op[] {
  const ops: Op[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0; d--) {
    const v = trace[d] ?? new Int32Array(0);
    const at = (k: number): number => v[k + d + 1] ?? 0;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ type: "equal", text: a[--x] ?? "" });
      y--;
    }
    if (d > 0) {
      if (down) ops.push({ type: "add", text: b[--y] ?? "" });
      else ops.push({ type: "remove", text: a[--x] ?? "" });
    }
  }
  return ops.reverse();
}

/** A run of unchanged lines hidden between the changes. */
export type DiffSkip = { type: "skip"; count: number; lines: DiffLine[] };

/** Keep `context` unchanged lines around each change and fold the rest into skips. */
export function collapseUnchanged(
  lines: readonly DiffLine[],
  context = 3,
): (DiffLine | DiffSkip)[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.type === "equal") return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) {
      keep[j] = true;
    }
  });
  const out: (DiffLine | DiffSkip)[] = [];
  let run: DiffLine[] = [];
  const flush = (): void => {
    // Hiding a single line saves nothing.
    const [only] = run;
    if (run.length === 1 && only) out.push(only);
    else if (run.length > 1) out.push({ type: "skip", count: run.length, lines: run });
    run = [];
  };
  lines.forEach((line, i) => {
    if (keep[i]) {
      flush();
      out.push(line);
    } else {
      run.push(line);
    }
  });
  flush();
  return out;
}

/** Lines added and removed. */
export function diffStats(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type === "add") added++;
    else if (l.type === "remove") removed++;
  }
  return { added, removed };
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeysDeep((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/**
 * A body as lines to diff. JSON is pretty-printed (with its keys sorted when `sortKeys`), so
 * formatting and key order don't show up as changes; other text is split as it is.
 */
export function bodyLinesForDiff(
  text: string,
  options: { json: boolean; sortKeys: boolean },
): string[] {
  if (options.json) {
    try {
      const value = JSON.parse(text) as unknown;
      return JSON.stringify(options.sortKeys ? sortKeysDeep(value) : value, null, 2).split("\n");
    } catch {
      // not valid JSON after all: diff it as text
    }
  }
  if (text === "") return [];
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Headers that change on every response, hidden from header diffs unless asked for. */
export const VOLATILE_HEADERS: ReadonlySet<string> = new Set([
  "date",
  "age",
  "expires",
  "x-request-id",
  "x-amzn-requestid",
  "cf-ray",
  "x-runtime",
  "server-timing",
]);

export type HeaderChange = { name: string; before?: string; after?: string };

/** Headers added, removed or changed, by case-insensitive name, sorted by name. */
export function diffHeaders(
  before: readonly [string, string][],
  after: readonly [string, string][],
  options: { ignoreVolatile?: boolean } = {},
): HeaderChange[] {
  const group = (
    headers: readonly [string, string][],
  ): Map<string, { name: string; value: string }> => {
    const out = new Map<string, { name: string; value: string }>();
    for (const [name, value] of headers) {
      const key = name.toLowerCase();
      const prev = out.get(key);
      out.set(key, { name: prev?.name ?? name, value: prev ? `${prev.value}, ${value}` : value });
    }
    return out;
  };
  const a = group(before);
  const b = group(after);
  const changes: HeaderChange[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (options.ignoreVolatile && VOLATILE_HEADERS.has(key)) continue;
    const x = a.get(key);
    const y = b.get(key);
    if (x?.value === y?.value) continue;
    changes.push({
      name: y?.name ?? x?.name ?? key,
      ...(x ? { before: x.value } : {}),
      ...(y ? { after: y.value } : {}),
    });
  }
  return changes.sort((p, q) => p.name.toLowerCase().localeCompare(q.name.toLowerCase()));
}
