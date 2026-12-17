import { describe, expect, it } from "vitest";
import {
  collectRequests,
  csvField,
  newId,
  newRequestDef,
  runReportToCsv,
  runReportToJson,
  skippedEntry,
  summarizeRun,
  toRunEntry,
  type ExecutionResult,
  type Item,
  type RunEntry,
  type RunReport,
  type RunnableRequest,
} from "../src/index.js";

function item(
  partial: Partial<Item> & Pick<Item, "kind" | "name">,
  parentId: string | null = null,
): Item {
  return {
    id: newId(),
    workspaceId: null,
    parentId,
    sortOrder: 1,
    version: 0,
    updatedAt: "2026-12-17T00:00:00.000Z",
    deleted: false,
    ...(partial.kind === "request" ? { request: newRequestDef({ url: `/${partial.name}` }) } : {}),
    ...partial,
  };
}

function result(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    executionId: newId(),
    ok: true,
    request: { method: "GET", url: "http://x.dev/a", headers: [] },
    response: {
      status: 200,
      statusText: "OK",
      headers: [],
      bodyBase64: "",
      sizeBytes: { headers: 0, body: 0 },
      truncated: false,
      finalUrl: "http://x.dev/a",
      redirects: [],
    },
    timing: { dns: 1, tcp: 1, tls: 0, ttfb: 10, download: 2, total: 14.6 },
    assertions: [],
    unresolvedVariables: [],
    ...overrides,
  };
}

describe("collectRequests", () => {
  const col = item({ kind: "collection", name: "API" });
  const users = item({ kind: "folder", name: "Users", sortOrder: 2 }, col.id);
  const first = item({ kind: "request", name: "first", sortOrder: 1 }, col.id);
  const list = item({ kind: "request", name: "list", sortOrder: 1 }, users.id);
  const admin = item({ kind: "folder", name: "Admin", sortOrder: 2 }, users.id);
  const ban = item({ kind: "request", name: "ban" }, admin.id);
  const last = item({ kind: "request", name: "last", sortOrder: 3 }, col.id);
  const gone = item({ kind: "request", name: "gone", deleted: true, sortOrder: 0 }, col.id);
  const other = item({ kind: "collection", name: "Other" });
  const elsewhere = item({ kind: "request", name: "elsewhere" }, other.id);
  const all = [last, ban, admin, list, users, first, gone, col, other, elsewhere];

  it("walks depth first in sidebar order and records folder paths", () => {
    const run = collectRequests(all, col.id);
    expect(run.map((r) => r.name)).toEqual(["first", "list", "ban", "last"]);
    expect(run.map((r) => r.path)).toEqual([[], ["Users"], ["Users", "Admin"], []]);
    expect(run[0]?.request.url).toBe("/first");
  });

  it("runs a folder with paths relative to it", () => {
    const run = collectRequests(all, users.id);
    expect(run.map((r) => [r.name, r.path])).toEqual([
      ["list", []],
      ["ban", ["Admin"]],
    ]);
  });

  it("leaves out WebSocket requests, which a run can't check", () => {
    const root = item({ kind: "collection", name: "Mixed" });
    const http = item({ kind: "request", name: "http" }, root.id);
    const socket = item(
      {
        kind: "request",
        name: "socket",
        request: newRequestDef({ protocol: "websocket", url: "ws://x" }),
      },
      root.id,
    );
    expect(collectRequests([root, http, socket], root.id).map((r) => r.name)).toEqual(["http"]);
  });

  it("breaks sort order ties by name", () => {
    const root = item({ kind: "collection", name: "Tie" });
    const b = item({ kind: "request", name: "b" }, root.id);
    const a = item({ kind: "request", name: "a" }, root.id);
    const a2 = item({ kind: "request", name: "a" }, root.id);
    expect(collectRequests([b, a, a2, root], root.id).map((r) => r.name)).toEqual(["a", "a", "b"]);
  });

  it("runs a single request, and skips requests without a definition", () => {
    expect(collectRequests(all, ban.id).map((r) => r.name)).toEqual(["ban"]);
    const root = item({ kind: "collection", name: "Empty" });
    const bare: Item = { ...item({ kind: "request", name: "bare" }, root.id) };
    delete bare.request;
    expect(collectRequests([root, bare], root.id)).toEqual([]);
  });

  it("returns nothing for a missing or deleted root", () => {
    expect(collectRequests(all, newId())).toEqual([]);
    expect(collectRequests(all, gone.id)).toEqual([]);
  });

  it("does not loop on a cycle", () => {
    const a = item({ kind: "folder", name: "A" });
    const b = item({ kind: "folder", name: "B" }, a.id);
    a.parentId = b.id;
    const r = item({ kind: "request", name: "r" }, b.id);
    expect(collectRequests([a, b, r], a.id).map((x) => x.name)).toEqual(["r"]);
  });
});

describe("toRunEntry", () => {
  const def = newRequestDef({
    method: "POST",
    url: "{{baseUrl}}/login",
    assertions: [
      { id: "s", enabled: true, source: "status", operator: "eq", expected: "200" },
      { id: "t", enabled: true, source: "jsonpath", path: "$.token", operator: "exists" },
    ],
  });
  const req: RunnableRequest = { itemId: newId(), name: "Login", path: ["Auth"], request: def };

  it("passes when every assertion passes and keeps the saved URL", () => {
    const entry = toRunEntry(
      req,
      result({
        assertions: [
          { id: "s", passed: true, message: "ok" },
          { id: "t", passed: true, message: "ok" },
        ],
      }),
    );
    expect(entry).toMatchObject({
      name: "Login",
      path: ["Auth"],
      method: "POST",
      url: "{{baseUrl}}/login",
      outcome: "passed",
      status: 200,
      statusText: "OK",
      timeMs: 15,
    });
    expect(entry.assertions.map((a) => a.name)).toEqual([
      "Status equals 200",
      "JSONPath $.token exists",
    ]);
    expect(entry.error).toBeUndefined();
  });

  it("passes with no assertions", () => {
    expect(toRunEntry(req, result()).outcome).toBe("passed");
  });

  it("fails on a failed assertion and masks secrets in messages", () => {
    const entry = toRunEntry(
      req,
      result({
        assertions: [
          { id: "s", passed: true, message: "ok" },
          { id: "unknown", passed: false, message: "got hunter2 instead" },
        ],
      }),
      ["hunter2"],
    );
    expect(entry.outcome).toBe("failed");
    expect(entry.assertions[1]).toEqual({
      name: "unknown",
      passed: false,
      message: "got •••••• instead",
    });
  });

  it("reports a request error without a response", () => {
    const { response: _r, timing: _t, ...rest } = result();
    const entry = toRunEntry(
      req,
      {
        ...rest,
        ok: false,
        error: { code: "ECONNREFUSED", message: "Connection refused by s3cret.dev" },
      },
      ["s3cret"],
    );
    expect(entry.outcome).toBe("error");
    expect(entry.error).toBe("Connection refused by ••••••.dev");
    expect(entry.status).toBeUndefined();
    expect(entry.timeMs).toBeUndefined();
  });

  it("marks a cancelled request without an error message", () => {
    const { response: _r, ...rest } = result();
    const entry = toRunEntry(req, {
      ...rest,
      ok: false,
      cancelled: true,
      error: { code: "CANCELLED", message: "Cancelled" },
    });
    expect(entry.outcome).toBe("cancelled");
    expect(entry.error).toBeUndefined();
  });

  it("builds a row for a request that never ran", () => {
    expect(skippedEntry(req)).toEqual({
      itemId: req.itemId,
      name: "Login",
      path: ["Auth"],
      method: "POST",
      url: "{{baseUrl}}/login",
      outcome: "cancelled",
      assertions: [],
      captures: [],
    });
  });

  it("fails a request whose capture failed and masks secrets in capture messages", () => {
    const entry = toRunEntry(
      req,
      {
        ...result(),
        assertions: [],
        captures: [
          { id: "c1", variable: "token", saved: true, value: "s3cret", message: "Saved {{token}}" },
          {
            id: "c2",
            variable: "id",
            saved: false,
            message: "{{id}} from JSONPath $.s3cret: Nothing was found.",
          },
        ],
      },
      ["s3cret"],
    );
    expect(entry.outcome).toBe("failed");
    expect(entry.captures).toEqual([
      { variable: "token", saved: true, message: "Saved {{token}}" },
      {
        variable: "id",
        saved: false,
        message: "{{id}} from JSONPath $.••••••: Nothing was found.",
      },
    ]);
    expect(JSON.stringify(entry)).not.toContain("s3cret");
    const passing = toRunEntry(req, {
      ...result(),
      assertions: [],
      captures: [{ id: "c1", variable: "token", saved: true, message: "Saved {{token}}" }],
    });
    expect(passing.outcome).toBe("passed");
  });
});

const entries: RunEntry[] = [
  {
    itemId: newId(),
    name: "ok",
    path: [],
    method: "GET",
    url: "/ok",
    outcome: "passed",
    status: 200,
    statusText: "OK",
    timeMs: 10,
    assertions: [{ name: "Status equals 200", passed: true, message: "ok" }],
    captures: [
      { variable: "token", saved: true, message: "Saved {{token}}" },
      { variable: "userId", saved: true, message: "Saved {{userId}}" },
    ],
  },
  {
    itemId: newId(),
    name: 'say "hi", again',
    path: ["A", "B"],
    method: "POST",
    url: "=HYPERLINK(1)",
    outcome: "failed",
    status: 500,
    statusText: "Server Error",
    timeMs: 25,
    assertions: [
      { name: "Status equals 200", passed: false, message: "Status equals 200, but got 500" },
      { name: "Body contains x", passed: false, message: "Body contains x: missing\nline" },
    ],
    captures: [{ variable: "id", saved: false, message: "{{id}} from JSONPath $.id: Nothing" }],
  },
  {
    itemId: newId(),
    name: "down",
    path: [],
    method: "GET",
    url: "/down",
    outcome: "error",
    error: "Connection refused",
    assertions: [],
    captures: [],
  },
  {
    itemId: newId(),
    name: "never",
    path: [],
    method: "GET",
    url: "/never",
    outcome: "cancelled",
    assertions: [],
    captures: [],
  },
];

const report: RunReport = {
  name: "API",
  environment: "Local",
  startedAt: "2026-12-17T10:00:00.000Z",
  finishedAt: "2026-12-17T10:00:01.000Z",
  summary: summarizeRun(entries),
  entries,
};

describe("summarizeRun", () => {
  it("counts outcomes, assertions and time", () => {
    expect(report.summary).toEqual({
      total: 4,
      passed: 1,
      failed: 1,
      errors: 1,
      cancelled: 1,
      assertionsPassed: 1,
      assertionsTotal: 3,
      totalTimeMs: 35,
    });
    expect(summarizeRun([]).total).toBe(0);
  });
});

describe("report export", () => {
  it("writes JSON that parses back to the report", () => {
    const json = runReportToJson(report);
    expect(json.endsWith("\n")).toBe(true);
    expect(JSON.parse(json)).toEqual(report);
  });

  it("writes one CSV row per request with quoting and formula guards", () => {
    const lines = runReportToCsv(report).split("\r\n");
    expect(lines[0]).toBe(
      "Folder,Request,Method,URL,Outcome,Status,Time (ms),Assertions passed,Assertions total,Captured,Failures,Error",
    );
    expect(lines[1]).toBe(',ok,GET,/ok,passed,200,10,1,1,"token, userId",,');
    // The newline inside a quoted field stays in the field; rows end with CRLF.
    expect(lines[2]).toBe(
      'A / B,"say ""hi"", again",POST,\'=HYPERLINK(1),failed,500,25,0,2,,"Status equals 200, but got 500; Body contains x: missing\nline; {{id}} from JSONPath $.id: Nothing",',
    );
    expect(lines[3]).toBe(",down,GET,/down,error,,,0,0,,,Connection refused");
    expect(lines[4]).toBe(",never,GET,/never,cancelled,,,0,0,,,");
    expect(lines[5]).toBe("");
  });

  it("guards formula characters but leaves numbers alone", () => {
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("-x")).toBe("'-x");
    expect(csvField("@a")).toBe("'@a");
    expect(csvField("\tx")).toBe("'\tx");
    expect(csvField(-5)).toBe("-5");
    expect(csvField(undefined)).toBe("");
    expect(csvField("plain")).toBe("plain");
  });
});
