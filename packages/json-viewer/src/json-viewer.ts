/**
 * <json-viewer>: a framework-free custom element that renders any JSON value as a collapsible
 * tree. Children are only built when a node is expanded, and big arrays/objects render 500
 * children at a time, so very large documents stay responsive.
 */

type JsonValue = unknown;

export type PathCopyDetail = { path: string; value: JsonValue };

/** How many children are rendered before a "Show more" button. */
const PAGE_SIZE = 500;
/**
 * Children are built in batches of this size, yielding to the event loop between batches, so a
 * big page never blocks the UI in one long task.
 */
const CHUNK_SIZE = 100;
/** Long strings are cut in the tree (copy value still copies the whole string). */
const MAX_STRING_CHARS = 2_000;
/** Search stops collecting matches after this many, to bound the work on huge documents. */
const MAX_SEARCH_MATCHES = 1_000;

type NodeInfo = {
  value: JsonValue;
  path: string;
  depth: number;
  expanded: boolean;
  /** Container for child rows, created on first expand. */
  children: HTMLElement | null;
  rendered: number;
  /** How many children the current page will have once all its batches are built. */
  target: number;
  /** Whether a comma follows this node (it isn't the last child). */
  comma: boolean;
  toggle: HTMLButtonElement | null;
  summary: HTMLSpanElement | null;
  end: HTMLElement | null;
};

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** JSONPath for a child key: `$.name`, `$['odd key']`, `$[0]`. */
export function toJsonPath(parent: string, key: string | number): string {
  if (typeof key === "number") return `${parent}[${key}]`;
  if (IDENTIFIER.test(key)) return `${parent}.${key}`;
  return `${parent}['${key.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}']`;
}

function isContainer(v: JsonValue): v is Record<string, unknown> | unknown[] {
  return typeof v === "object" && v !== null;
}

function entriesOf(v: Record<string, unknown> | unknown[]): [string | number, unknown][] {
  return Array.isArray(v) ? v.map((x, i): [number, unknown] => [i, x]) : Object.entries(v);
}

function sizeOf(v: Record<string, unknown> | unknown[]): number {
  return Array.isArray(v) ? v.length : Object.keys(v).length;
}

function typeOf(v: JsonValue): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

const STYLE = `
:host {
  --jv-bg: transparent;
  --jv-text: #e6e8ee;
  --jv-muted: #9aa1b2;
  --jv-key: #9cdcfe;
  --jv-string: #ce9178;
  --jv-number: #b5cea8;
  --jv-boolean: #569cd6;
  --jv-null: #c586c0;
  --jv-hover: rgba(255, 255, 255, 0.06);
  --jv-mark: rgba(255, 210, 0, 0.35);
  --jv-accent: #5b8cff;
  --jv-font: ui-monospace, "Cascadia Code", Consolas, "SF Mono", monospace;
  display: block;
  background: var(--jv-bg);
  color: var(--jv-text);
  font-family: var(--jv-font);
  font-size: 13px;
  line-height: 1.6;
}
:host([theme="light"]) {
  --jv-text: #1f2328;
  --jv-muted: #59636e;
  --jv-key: #0550ae;
  --jv-string: #a31515;
  --jv-number: #116329;
  --jv-boolean: #0000ff;
  --jv-null: #8250df;
  --jv-hover: rgba(0, 0, 0, 0.05);
  --jv-mark: rgba(255, 200, 0, 0.45);
  --jv-accent: #0969da;
}
.tree { padding: 4px 0; }
.row { display: flex; align-items: baseline; padding-right: 8px; white-space: pre; color: var(--jv-muted); }
.row.leaf { padding-left: 18px; }
.row:hover { background: var(--jv-hover); }
.row:hover .copy, .row:focus-within .copy { visibility: visible; }
.children { margin-left: 16px; border-left: 1px solid var(--jv-hover); }
.toggle, .copy, .more {
  font: inherit; color: var(--jv-muted); background: none; border: none; padding: 0; cursor: pointer;
}
.toggle { width: 14px; margin-right: 4px; text-align: center; flex: none; }
.toggle:focus-visible, .copy:focus-visible, .more:focus-visible, .key:focus-visible {
  outline: 2px solid var(--jv-accent); outline-offset: 1px;
}
.key { color: var(--jv-key); cursor: pointer; }
.key:hover { text-decoration: underline; }
.index { color: var(--jv-muted); }
.punct, .summary { color: var(--jv-muted); }
.summary { margin-left: 4px; }
.string { color: var(--jv-string); white-space: pre-wrap; word-break: break-all; }
.number { color: var(--jv-number); }
.boolean { color: var(--jv-boolean); }
.null { color: var(--jv-null); }
.copy { visibility: hidden; margin-left: 8px; font-size: 11px; }
.more { margin: 2px 0 2px 18px; color: var(--jv-accent); }
mark { background: var(--jv-mark); color: inherit; border-radius: 2px; }
`;

export class JsonViewer extends HTMLElement {
  static get observedAttributes(): string[] {
    return ["expand-depth", "search"];
  }

  private _data: JsonValue = undefined;
  private _hasData = false;
  private readonly root: ShadowRoot;
  private readonly tree: HTMLDivElement;
  private readonly nodes = new WeakMap<Element, NodeInfo>();
  /** Paths that must be expanded because they lead to a search match. */
  private forced = new Set<string>();
  private term = "";
  private _matchCount = 0;
  /** Bumped on every full render, so batches scheduled for an older tree are dropped. */
  private generation = 0;
  private pendingBatches = 0;
  private idleWaiters: (() => void)[] = [];
  /** Longest single batch of row building so far, in ms (used by the performance test). */
  longestTaskMs = 0;
  /** One copy button, moved into whichever row is hovered or focused. */
  private readonly copyButton: HTMLButtonElement;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.tree = document.createElement("div");
    this.tree.className = "tree";
    this.tree.setAttribute("role", "tree");
    this.root.append(style, this.tree);
    this.copyButton = document.createElement("button");
    this.copyButton.type = "button";
    this.copyButton.className = "copy";
    this.copyButton.textContent = "copy";
    this.tree.addEventListener("click", (e) => this.onClick(e));
    this.tree.addEventListener("keydown", (e) => this.onKeyDown(e));
    this.tree.addEventListener("mouseover", (e) => this.placeCopyButton(e.target));
    this.tree.addEventListener("focusin", (e) => this.placeCopyButton(e.target));
  }

  /** Move the shared copy button into the row under the pointer or focus. */
  private placeCopyButton(target: EventTarget | null): void {
    const row = (target as Element | null)?.closest?.(".row:not(.end)");
    if (!row || row === this.copyButton.parentElement) return;
    const node = this.nodeFor(row);
    if (!node) return;
    this.copyButton.setAttribute("aria-label", `Copy value at ${node.info.path}`);
    row.append(this.copyButton);
  }

  /** The JSON value to show. Any value that `JSON.parse` can return is accepted. */
  get data(): JsonValue {
    return this._data;
  }

  set data(value: JsonValue) {
    this._data = value;
    this._hasData = true;
    this.render();
  }

  get expandDepth(): number {
    const raw = this.getAttribute("expand-depth");
    const n = raw === null ? 2 : Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 2;
  }

  /** Text to highlight. Nodes that lead to a match are expanded. */
  get search(): string {
    return this.term;
  }

  set search(term: string) {
    this.setAttribute("search", term);
  }

  /** Number of matches found by the current search (capped at 1,000). */
  get matchCount(): number {
    return this._matchCount;
  }

  attributeChangedCallback(name: string, oldValue: string | null, value: string | null): void {
    if (oldValue === value) return;
    if (name === "search") this.term = value ?? "";
    if (this._hasData) this.render();
  }

  /** Expand every rendered node down to `depth` levels (Infinity expands everything). */
  expandAll(depth = Infinity): void {
    const walk = (container: Element): void => {
      for (const row of Array.from(container.children)) {
        const info = this.nodes.get(row);
        if (!info || !isContainer(info.value) || info.depth >= depth) continue;
        if (!info.expanded) this.setExpanded(row as HTMLElement, info, true);
        if (info.children) walk(info.children);
      }
    };
    walk(this.tree);
  }

  /** Collapse every node below the root. */
  collapseAll(): void {
    const walk = (container: Element): void => {
      for (const child of Array.from(container.children)) {
        const info = this.nodes.get(child);
        if (!info?.children) continue;
        walk(info.children);
        if (info.expanded && info.depth > 0) this.setExpanded(child as HTMLElement, info, false);
      }
    };
    walk(this.tree);
  }

  /** Resolves once every scheduled batch of rows has been built. */
  whenRendered(): Promise<void> {
    if (this.pendingBatches === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private render(): void {
    this.generation++;
    this.tree.textContent = "";
    this.forced = new Set();
    this._matchCount = 0;
    if (this.term !== "") this.collectMatches(this._data, "$", "");
    this.tree.append(this.buildRow(null, this._data, "$", 0, false));
  }

  /** Walk the data once to count matches and remember which nodes must open to show them. */
  private collectMatches(value: JsonValue, path: string, key: string): boolean {
    const needle = this.term.toLowerCase();
    let found = key.toLowerCase().includes(needle);
    if (!isContainer(value)) {
      found = found || String(value).toLowerCase().includes(needle);
      if (found) this._matchCount++;
      return found;
    }
    if (found) this._matchCount++;
    let childMatched = false;
    for (const [k, v] of entriesOf(value)) {
      if (this._matchCount >= MAX_SEARCH_MATCHES) break;
      const hit = this.collectMatches(v, toJsonPath(path, k), typeof k === "string" ? k : "");
      childMatched = childMatched || hit;
    }
    if (childMatched) this.forced.add(path);
    return found || childMatched;
  }

  private text(content: string, className: string): HTMLSpanElement {
    const span = document.createElement("span");
    span.className = className;
    this.appendHighlighted(span, content);
    return span;
  }

  private appendHighlighted(el: HTMLElement, content: string): void {
    if (this.term === "") {
      el.textContent = content;
      return;
    }
    const lower = content.toLowerCase();
    const needle = this.term.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(needle, from);
      if (at === -1) break;
      if (at > from) el.append(content.slice(from, at));
      const mark = document.createElement("mark");
      mark.textContent = content.slice(at, at + needle.length);
      el.append(mark);
      from = at + needle.length;
    }
    if (from < content.length) el.append(content.slice(from));
  }

  private buildRow(
    key: string | number | null,
    value: JsonValue,
    path: string,
    depth: number,
    trailingComma: boolean,
  ): HTMLElement {
    // Kept deliberately lean (few elements and attributes per row): this is the hot path when
    // a large document is shown.
    const wrapper = document.createElement("div");
    wrapper.setAttribute("role", "treeitem");
    const row = document.createElement("div");
    wrapper.append(row);

    const container = isContainer(value);
    const info: NodeInfo = {
      value,
      path,
      depth,
      expanded: false,
      children: null,
      rendered: 0,
      target: 0,
      comma: trailingComma,
      toggle: null,
      summary: null,
      end: null,
    };

    if (container) {
      row.className = "row";
      const toggle = document.createElement("button");
      toggle.className = "toggle";
      row.append(toggle);
      info.toggle = toggle;
    } else {
      row.className = "row leaf";
    }

    if (key !== null) {
      const keyEl =
        typeof key === "number"
          ? this.text(String(key), "key index")
          : this.text(JSON.stringify(key), "key");
      keyEl.tabIndex = 0;
      row.append(keyEl);
    }

    if (container) {
      const open = Array.isArray(value) ? "[" : "{";
      row.append(key !== null ? `: ${open}` : open);
      const summary = document.createElement("span");
      summary.className = "summary";
      row.append(summary);
      info.summary = summary;
    } else {
      if (key !== null) row.append(": ");
      row.append(this.leaf(value));
      if (trailingComma) row.append(",");
    }

    this.nodes.set(wrapper, info);
    if (container) {
      const expand = depth < this.expandDepth || this.forced.has(path);
      this.setExpanded(wrapper, info, expand);
    }
    return wrapper;
  }

  private punct(s: string): HTMLSpanElement {
    const span = document.createElement("span");
    span.className = "punct";
    span.textContent = s;
    return span;
  }

  private leaf(value: JsonValue): HTMLSpanElement {
    const type = typeOf(value);
    if (type === "string") {
      const s = value as string;
      const shown = s.length > MAX_STRING_CHARS ? `${s.slice(0, MAX_STRING_CHARS)}…` : s;
      const span = this.text(JSON.stringify(shown), "string");
      if (s.length > MAX_STRING_CHARS) span.title = `${s.length.toLocaleString()} characters`;
      return span;
    }
    if (type === "number" || type === "boolean" || type === "null") {
      return this.text(String(value), type);
    }
    // Not a JSON value (undefined, function, ...): show it as text rather than failing.
    return this.text(String(value), "null");
  }

  private setExpanded(wrapper: HTMLElement, info: NodeInfo, expanded: boolean): void {
    if (!isContainer(info.value)) return;
    info.expanded = expanded;
    wrapper.setAttribute("aria-expanded", String(expanded));
    const isArray = Array.isArray(info.value);
    const n = sizeOf(info.value);
    const close = isArray ? "]" : "}";
    const comma = info.comma ? "," : "";
    if (info.toggle) {
      info.toggle.textContent = expanded ? "▾" : "▸";
      info.toggle.setAttribute("aria-label", expanded ? "Collapse" : "Expand");
    }
    if (info.summary) {
      const noun = isArray ? (n === 1 ? "item" : "items") : n === 1 ? "key" : "keys";
      info.summary.textContent = expanded
        ? ""
        : `${n === 0 ? "" : "…"}${close}${comma} ${n} ${noun}`;
    }

    if (!expanded) {
      if (info.children) info.children.hidden = true;
      if (info.end) info.end.hidden = true;
      return;
    }

    if (!info.children) {
      info.children = document.createElement("div");
      info.children.className = "children";
      info.children.setAttribute("role", "group");
      info.end = document.createElement("div");
      info.end.className = "row end";
      info.end.append(this.punct(`  ${close}${comma}`));
      wrapper.append(info.children, info.end);
      this.renderMore(info);
    }
    info.children.hidden = false;
    if (info.end) info.end.hidden = false;
  }

  /** Start rendering the next page of children of an expanded node. */
  private renderMore(info: NodeInfo): void {
    if (!info.children || !isContainer(info.value)) return;
    const lastChild = info.children.lastElementChild;
    if (lastChild?.classList.contains("more")) lastChild.remove();
    info.target = Math.min(sizeOf(info.value), info.rendered + PAGE_SIZE);
    this.renderBatch(info, this.generation);
  }

  private renderBatch(info: NodeInfo, generation: number): void {
    if (generation !== this.generation || !info.children || !isContainer(info.value)) return;
    const started = performance.now();
    const value = info.value;
    const isArray = Array.isArray(value);
    const keys = isArray ? null : Object.keys(value);
    const total = isArray ? value.length : (keys as string[]).length;
    const fragment = document.createDocumentFragment();
    const stop = Math.min(info.target, info.rendered + CHUNK_SIZE);
    for (let i = info.rendered; i < stop; i++) {
      const k: string | number = isArray ? i : ((keys as string[])[i] as string);
      const v = isArray ? value[i] : (value as Record<string, unknown>)[k];
      fragment.append(this.buildRow(k, v, toJsonPath(info.path, k), info.depth + 1, i < total - 1));
    }
    info.rendered = stop;
    info.children.append(fragment);

    if (stop < info.target) {
      this.pendingBatches++;
      setTimeout(() => {
        this.pendingBatches--;
        this.renderBatch(info, generation);
        this.notifyIdle();
      }, 0);
    } else if (total > stop) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "more";
      more.textContent = `Show more (${(total - stop).toLocaleString()} remaining)`;
      info.children.append(more);
    }
    this.longestTaskMs = Math.max(this.longestTaskMs, performance.now() - started);
  }

  private notifyIdle(): void {
    if (this.pendingBatches !== 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private nodeFor(target: Element): { wrapper: HTMLElement; info: NodeInfo } | null {
    let el: Element | null = target;
    while (el && el !== this.tree) {
      const info = this.nodes.get(el);
      if (info) return { wrapper: el as HTMLElement, info };
      el = el.parentElement;
    }
    return null;
  }

  private onClick(e: Event): void {
    const actionEl = (e.target as Element | null)?.closest<HTMLElement>(
      ".toggle, .key, .copy, .more",
    );
    if (!actionEl) return;
    if (actionEl.classList.contains("more")) {
      const owner = actionEl.parentElement?.parentElement;
      const info = owner ? this.nodes.get(owner) : undefined;
      if (info) this.renderMore(info);
      return;
    }
    const node = this.nodeFor(actionEl);
    if (!node) return;
    if (actionEl.classList.contains("toggle")) {
      this.setExpanded(node.wrapper, node.info, !node.info.expanded);
    } else if (actionEl.classList.contains("key")) {
      this.copyPath(node.info);
    } else {
      this.copyValue(node.info);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (!target?.classList.contains("key")) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const node = this.nodeFor(target);
      if (node) this.copyPath(node.info);
    }
  }

  private copyPath(info: NodeInfo): void {
    void navigator.clipboard?.writeText(info.path).catch(() => undefined);
    this.dispatchEvent(
      new CustomEvent<PathCopyDetail>("path-copy", {
        detail: { path: info.path, value: info.value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private copyValue(info: NodeInfo): void {
    const text =
      typeof info.value === "string" ? info.value : (JSON.stringify(info.value, null, 2) ?? "");
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    this.dispatchEvent(
      new CustomEvent<PathCopyDetail>("value-copy", {
        detail: { path: info.path, value: info.value },
        bubbles: true,
        composed: true,
      }),
    );
  }
}

/** Register `<json-viewer>` once. Safe to call more than once. */
export function defineJsonViewer(tag = "json-viewer"): void {
  if (!customElements.get(tag)) customElements.define(tag, JsonViewer);
}

declare global {
  interface HTMLElementTagNameMap {
    "json-viewer": JsonViewer;
  }
}
