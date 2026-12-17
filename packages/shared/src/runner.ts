import { describeAssertion } from "./assertions.js";
import { maskText } from "./mask.js";
import type { ExecutionResult, Item, RequestDef } from "./schemas.js";

/** A saved request picked up by a run, with the folders above it inside the run's root. */
export type RunnableRequest = {
  itemId: string;
  name: string;
  /** Folder names between the run's root and the request, outermost first. */
  path: string[];
  request: RequestDef;
};

export type RunOutcome = "passed" | "failed" | "error" | "cancelled";

export type RunEntry = {
  itemId: string;
  name: string;
  path: string[];
  method: string;
  /** The saved URL, with `{{variables}}` left in, so resolved secrets never reach a report. */
  url: string;
  outcome: RunOutcome;
  status?: number;
  statusText?: string;
  timeMs?: number;
  error?: string;
  assertions: { name: string; passed: boolean; message: string }[];
  /** Variables the request saved from its response. Values are left out of reports. */
  captures: { variable: string; saved: boolean; message: string }[];
};

export type RunSummary = {
  total: number;
  passed: number;
  failed: number;
  errors: number;
  cancelled: number;
  assertionsPassed: number;
  assertionsTotal: number;
  totalTimeMs: number;
};

export type RunReport = {
  /** The collection or folder that was run. */
  name: string;
  environment: string | null;
  startedAt: string;
  finishedAt: string;
  summary: RunSummary;
  entries: RunEntry[];
};

const bySidebarOrder = (a: Item, b: Item): number =>
  a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Every saved HTTP request under `rootId` (a collection, folder or request), depth first in the
 * order the sidebar shows them. WebSocket requests are left out: they stay open, so a run can't
 * check them.
 */
export function collectRequests(items: readonly Item[], rootId: string): RunnableRequest[] {
  const live = items.filter((i) => !i.deleted);
  const root = live.find((i) => i.id === rootId);
  if (!root) return [];
  const children = new Map<string, Item[]>();
  for (const item of live) {
    if (item.parentId === null) continue;
    const list = children.get(item.parentId) ?? [];
    list.push(item);
    children.set(item.parentId, list);
  }
  const out: RunnableRequest[] = [];
  const seen = new Set<string>();
  const visit = (item: Item, path: string[]): void => {
    if (seen.has(item.id)) return; // a corrupt tree must not loop forever
    seen.add(item.id);
    if (item.kind === "request") {
      if (item.request && item.request.protocol !== "websocket") {
        out.push({ itemId: item.id, name: item.name, path, request: item.request });
      }
      return;
    }
    const inner = item.id === root.id ? path : [...path, item.name];
    for (const child of [...(children.get(item.id) ?? [])].sort(bySidebarOrder)) {
      visit(child, inner);
    }
  };
  visit(root, []);
  return out;
}

/** Turn one result into a report row. `secrets` are masked out of every message. */
export function toRunEntry(
  req: RunnableRequest,
  result: ExecutionResult,
  secrets: readonly string[] = [],
): RunEntry {
  const mask = (text: string): string => maskText(text, secrets);
  const names = new Map(req.request.assertions.map((a) => [a.id, describeAssertion(a)]));
  const assertions = result.assertions.map((a) => ({
    name: mask(names.get(a.id) ?? a.id),
    passed: a.passed,
    message: mask(a.message),
  }));
  const captures = (result.captures ?? []).map((c) => ({
    variable: c.variable,
    saved: c.saved,
    message: mask(c.message),
  }));
  // A capture that failed leaves later requests without their value, so it fails the request.
  const outcome: RunOutcome = result.cancelled
    ? "cancelled"
    : !result.response
      ? "error"
      : assertions.every((a) => a.passed) && captures.every((c) => c.saved)
        ? "passed"
        : "failed";
  return {
    itemId: req.itemId,
    name: req.name,
    path: req.path,
    method: req.request.method,
    url: req.request.url,
    outcome,
    ...(result.response
      ? { status: result.response.status, statusText: result.response.statusText }
      : {}),
    ...(result.timing ? { timeMs: Math.round(result.timing.total) } : {}),
    ...(result.error && !result.cancelled ? { error: mask(result.error.message) } : {}),
    assertions,
    captures,
  };
}

/** A row for a request the run never reached, because it was cancelled or stopped. */
export function skippedEntry(req: RunnableRequest): RunEntry {
  return {
    itemId: req.itemId,
    name: req.name,
    path: req.path,
    method: req.request.method,
    url: req.request.url,
    outcome: "cancelled",
    assertions: [],
    captures: [],
  };
}

export function summarizeRun(entries: readonly RunEntry[]): RunSummary {
  const count = (o: RunOutcome): number => entries.filter((e) => e.outcome === o).length;
  const all = entries.flatMap((e) => e.assertions);
  return {
    total: entries.length,
    passed: count("passed"),
    failed: count("failed"),
    errors: count("error"),
    cancelled: count("cancelled"),
    assertionsPassed: all.filter((a) => a.passed).length,
    assertionsTotal: all.length,
    totalTimeMs: entries.reduce((sum, e) => sum + (e.timeMs ?? 0), 0),
  };
}

export function runReportToJson(report: RunReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const CSV_COLUMNS = [
  "Folder",
  "Request",
  "Method",
  "URL",
  "Outcome",
  "Status",
  "Time (ms)",
  "Assertions passed",
  "Assertions total",
  "Captured",
  "Failures",
  "Error",
] as const;

/**
 * Quote a CSV field. Fields that a spreadsheet would run as a formula (starting with `=`, `+`,
 * `-`, `@`, tab or carriage return) get a leading apostrophe, so a hostile response can't
 * inject one.
 */
export function csvField(value: string | number | undefined): string {
  let text = value === undefined ? "" : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * One row per request. Failures lists failed assertions and captures by their messages, which
 * name them; Captured lists the variables that were saved.
 */
export function runReportToCsv(report: RunReport): string {
  const rows = report.entries.map((e) => [
    e.path.join(" / "),
    e.name,
    e.method,
    e.url,
    e.outcome,
    e.status,
    e.timeMs,
    e.assertions.filter((a) => a.passed).length,
    e.assertions.length,
    e.captures
      .filter((c) => c.saved)
      .map((c) => c.variable)
      .join(", "),
    [
      ...e.assertions.filter((a) => !a.passed).map((a) => a.message),
      ...e.captures.filter((c) => !c.saved).map((c) => c.message),
    ].join("; "),
    e.error,
  ]);
  return [CSV_COLUMNS, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}
