import { beforeAll, describe, expect, it } from "vitest";
import {
  defineJsonViewer,
  toJsonPath,
  type JsonViewer,
  type PathCopyDetail,
} from "../src/index.js";

beforeAll(() => {
  defineJsonViewer();
  defineJsonViewer(); // a second call is a no-op
});

function mount(data: unknown, attrs: Record<string, string> = {}): JsonViewer {
  const el = document.createElement("json-viewer");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.append(el);
  el.data = data;
  return el;
}

const shadow = (el: JsonViewer): ShadowRoot => el.shadowRoot!;
const text = (el: JsonViewer): string => shadow(el).querySelector(".tree")!.textContent ?? "";
const keys = (el: JsonViewer): string[] =>
  Array.from(shadow(el).querySelectorAll(".key")).map((k) => k.textContent ?? "");

describe("toJsonPath", () => {
  it("uses dot, bracket and index notation", () => {
    expect(toJsonPath("$", "data")).toBe("$.data");
    expect(toJsonPath("$.data", 0)).toBe("$.data[0]");
    expect(toJsonPath("$", "odd key")).toBe("$['odd key']");
    expect(toJsonPath("$", "it's\\")).toBe("$['it\\'s\\\\']");
    expect(toJsonPath("$", "_ok$1")).toBe("$._ok$1");
  });
});

describe("<json-viewer> rendering", () => {
  it("renders every primitive type with its own style", () => {
    const el = mount({ s: "hi", n: 4.5, t: true, z: null });
    const root = shadow(el);
    expect(root.querySelector(".string")!.textContent).toBe('"hi"');
    expect(root.querySelector(".number")!.textContent).toBe("4.5");
    expect(root.querySelector(".boolean")!.textContent).toBe("true");
    expect(root.querySelector(".null")!.textContent).toBe("null");
    expect(keys(el)).toEqual(['"s"', '"n"', '"t"', '"z"']);
  });

  it("renders a top-level primitive", () => {
    expect(text(mount("just text"))).toContain('"just text"');
    expect(text(mount(42))).toContain("42");
  });

  it("uses a shadow root with role=tree", () => {
    const el = mount({});
    expect(shadow(el).querySelector('[role="tree"]')).not.toBeNull();
    expect(shadow(el).querySelector("style")!.textContent).toContain("--jv-key");
  });

  it("cuts very long strings in the tree", () => {
    const el = mount({ s: "x".repeat(5000) });
    const str = shadow(el).querySelector(".string") as HTMLElement;
    expect(str.textContent!.length).toBeLessThan(2100);
    expect(str.title).toBe("5,000 characters");
  });

  it("reflects the theme attribute for styling", () => {
    const el = mount({}, { theme: "light" });
    expect(el.getAttribute("theme")).toBe("light");
    expect(shadow(el).querySelector("style")!.textContent).toContain(':host([theme="light"])');
  });
});

describe("<json-viewer> expand and collapse", () => {
  const nested = { a: { b: { c: { d: 1 } } }, list: [1, 2, 3] };

  it("expands two levels by default", () => {
    const el = mount(nested);
    expect(keys(el)).toEqual(['"a"', '"b"', '"list"', "0", "1", "2"]);
    // "b" is at depth 2, so it is collapsed with a key count.
    expect(text(el)).toContain("…} 1 key");
  });

  it("honours expand-depth", () => {
    const el = mount(nested, { "expand-depth": "0" });
    expect(keys(el)).toEqual([]);
    expect(text(el)).toContain("…} 2 keys");
    el.setAttribute("expand-depth", "10");
    expect(keys(el)).toContain('"d"');
    el.setAttribute("expand-depth", "nonsense");
    expect(el.expandDepth).toBe(2);
  });

  it("shows item counts on collapsed arrays and toggles on click", () => {
    const el = mount({ list: [1, 2, 3], one: ["x"], empty: [] }, { "expand-depth": "1" });
    expect(text(el)).toContain("…], 3 items");
    expect(text(el)).toContain("…], 1 item");
    expect(text(el)).toContain("] 0 items");
    const toggles = shadow(el).querySelectorAll<HTMLButtonElement>(".toggle");
    const listToggle = toggles[1]!;
    expect(listToggle.getAttribute("aria-label")).toBe("Expand");
    listToggle.click();
    expect(listToggle.getAttribute("aria-label")).toBe("Collapse");
    expect(keys(el)).toContain("2");
    listToggle.click();
    const listGroup = shadow(el).querySelectorAll<HTMLElement>(".children")[1]!;
    expect(listGroup.hidden).toBe(true);
    listToggle.click();
    expect(listGroup.hidden).toBe(false);
  });

  it("expands and collapses everything", () => {
    const el = mount(nested, { "expand-depth": "0" });
    el.expandAll();
    expect(keys(el)).toContain('"d"');
    el.collapseAll();
    const visibleGroups = Array.from(shadow(el).querySelectorAll<HTMLElement>(".children")).filter(
      (g) => !g.hidden,
    );
    expect(visibleGroups).toHaveLength(1); // only the root stays open
  });
});

describe("<json-viewer> copy", () => {
  it("emits path-copy with the JSONPath when a key is clicked", () => {
    const el = mount({ data: [{ "user id": 7 }] }, { "expand-depth": "5" });
    const events: PathCopyDetail[] = [];
    el.addEventListener("path-copy", (e) => events.push((e as CustomEvent<PathCopyDetail>).detail));
    const key = Array.from(shadow(el).querySelectorAll<HTMLElement>(".key")).find(
      (k) => k.textContent === '"user id"',
    )!;
    key.click();
    expect(events).toEqual([{ path: "$.data[0]['user id']", value: 7 }]);
  });

  it("copies a path with the keyboard", () => {
    const el = mount({ a: 1 });
    const events: string[] = [];
    el.addEventListener("path-copy", (e) =>
      events.push((e as CustomEvent<PathCopyDetail>).detail.path),
    );
    const key = shadow(el).querySelector<HTMLElement>(".key")!;
    key.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    key.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    expect(events).toEqual(["$.a"]);
  });

  it("emits value-copy with the value", () => {
    const el = mount({ obj: { x: 1 } });
    let detail: PathCopyDetail | null = null;
    el.addEventListener("value-copy", (e) => (detail = (e as CustomEvent<PathCopyDetail>).detail));
    const row = shadow(el).querySelectorAll<HTMLElement>(".row")[1]!;
    row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    row.querySelector<HTMLButtonElement>(".copy")!.click();
    expect(detail).toEqual({ path: "$.obj", value: { x: 1 } });
  });
});

describe("<json-viewer> big arrays", () => {
  it("renders 500 children in batches, then more on demand", async () => {
    const el = mount(
      Array.from({ length: 1234 }, (_, i) => i),
      { "expand-depth": "1" },
    );
    const rootGroup = shadow(el).querySelector(".children")!;
    const rows = () => rootGroup.querySelectorAll(":scope > [role=treeitem]").length;
    const more = () => rootGroup.querySelector<HTMLButtonElement>(":scope > .more");
    expect(rows()).toBe(100); // the first batch is built straight away
    await el.whenRendered();
    expect(rows()).toBe(500);
    expect(more()!.textContent).toBe("Show more (734 remaining)");
    more()!.click();
    await el.whenRendered();
    expect(rows()).toBe(1000);
    more()!.click();
    await el.whenRendered();
    expect(rows()).toBe(1234);
    expect(more()).toBeNull();
  });

  it("drops batches scheduled for an older tree", async () => {
    const el = mount(
      Array.from({ length: 600 }, (_, i) => i),
      { "expand-depth": "1" },
    );
    el.data = [1, 2, 3];
    await el.whenRendered();
    expect(shadow(el).querySelectorAll("[role=treeitem] [role=treeitem]")).toHaveLength(3);
    await new Promise((r) => setTimeout(r, 20));
    expect(shadow(el).querySelectorAll("[role=treeitem] [role=treeitem]")).toHaveLength(3);
  });
});

describe("<json-viewer> search", () => {
  it("highlights matches and expands the nodes that contain them", () => {
    const el = mount(
      { deep: { deeper: { target: "Find ME here" } }, other: 1 },
      { "expand-depth": "0" },
    );
    el.search = "me";
    const marks = Array.from(shadow(el).querySelectorAll("mark")).map((m) => m.textContent);
    expect(marks).toEqual(["ME"]);
    expect(el.matchCount).toBe(1);
    expect(el.search).toBe("me");
    el.search = "";
    expect(shadow(el).querySelectorAll("mark")).toHaveLength(0);
    expect(el.matchCount).toBe(0);
  });

  it("matches keys and container keys", () => {
    const el = mount({ users: [{ name: "a" }], username: "b" }, { "expand-depth": "0" });
    el.search = "user";
    expect(el.matchCount).toBe(2);
    expect(shadow(el).querySelectorAll("mark")).toHaveLength(2);
  });
});

describe("<json-viewer> performance", () => {
  it("shows a 10 MB JSON document without blocking the UI for more than 200 ms", async () => {
    const items = Array.from({ length: 40_000 }, (_, i) => ({
      id: i,
      uuid: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      name: `User number ${i}`,
      email: `user${i}@example.test`,
      active: i % 2 === 0,
      score: i * 1.5,
      tags: ["alpha", "beta", "gamma"],
      address: { street: `${i} Main Street`, city: "Springfield", zip: "12345" },
      bio: "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(2),
    }));
    const json = JSON.stringify({ data: items });
    expect(json.length).toBeGreaterThanOrEqual(10 * 1024 * 1024);
    const parsed: unknown = JSON.parse(json);

    const el = document.createElement("json-viewer");
    document.body.append(el);
    const start = performance.now();
    el.data = parsed;
    const firstPaint = performance.now() - start;
    await el.whenRendered();

    const rows = shadow(el).querySelectorAll(".children .children > [role=treeitem]");
    expect(rows).toHaveLength(500);
    expect(shadow(el).querySelectorAll(".more")).toHaveLength(1);
    const elapsed = Math.max(firstPaint, el.longestTaskMs);
    console.log(
      `${(json.length / 1024 / 1024).toFixed(1)} MB: first batch ${firstPaint.toFixed(1)} ms, ` +
        `longest task ${el.longestTaskMs.toFixed(1)} ms`,
    );
    expect(elapsed).toBeLessThan(200);
  });
});
