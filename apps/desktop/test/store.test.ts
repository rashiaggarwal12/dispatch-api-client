import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newId, newRequestDef, type ExecutionResult, type Item } from "@dispatch/shared";
import { openLocalStore } from "../src/main/store";
import { HISTORY_BODY_BYTES } from "../src/main/store/history";

function tmpFile(): string {
  return join(mkdtempSync(join(tmpdir(), "dispatch-db-")), "nested", "dispatch.db");
}

function result(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    executionId: newId(),
    ok: true,
    request: { method: "GET", url: "https://x.dev/a", headers: [] },
    response: {
      status: 200,
      statusText: "OK",
      headers: [],
      bodyBase64: Buffer.from("hello").toString("base64"),
      sizeBytes: { headers: 10, body: 5 },
      truncated: false,
      finalUrl: "https://x.dev/a",
      redirects: [],
    },
    timing: { dns: 1, tcp: 1, tls: 0, ttfb: 1, download: 1, total: 12.6 },
    assertions: [],
    unresolvedVariables: [],
    ...overrides,
  };
}

describe("LocalDb", () => {
  it("runs migrations once and keeps data across reopen", async () => {
    const file = tmpFile();
    const a = await openLocalStore(file);
    expect(a.db.migrationVersion).toBe(1);
    a.kv.set("k", { n: 1 });
    a.db.close();
    expect(existsSync(file)).toBe(true);
    expect(existsSync(`${file}.tmp`)).toBe(false);

    const b = await openLocalStore(file);
    expect(b.db.migrationVersion).toBe(1);
    expect(b.kv.get("k")).toEqual({ n: 1 });
    expect(b.db.all("SELECT version FROM schema_migrations")).toEqual([{ version: 1 }]);
    b.db.close();
  });

  it("rolls back a failed transaction and keeps the file unchanged", async () => {
    const file = tmpFile();
    const s = await openLocalStore(file);
    s.kv.set("a", 1);
    expect(() =>
      s.db.transaction(() => {
        s.kv.set("a", 2);
        s.kv.set("b", 3);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(s.kv.get("a")).toBe(1);
    expect(s.kv.get("b")).toBeUndefined();
    s.db.close();
    const again = await openLocalStore(file);
    expect(again.kv.get("a")).toBe(1);
    again.db.close();
  });

  it("joins nested transactions into the outer one", async () => {
    const s = await openLocalStore(null);
    expect(() =>
      s.db.transaction(() => {
        s.db.transaction(() => s.kv.set("inner", 1));
        throw new Error("outer fails");
      }),
    ).toThrow();
    expect(s.kv.get("inner")).toBeUndefined();
  });
});

describe("KvRepo", () => {
  it("sets, overwrites, deletes and ignores broken JSON", async () => {
    const s = await openLocalStore(null);
    s.kv.set("x", [1]);
    s.kv.set("x", [2]);
    expect(s.kv.get("x")).toEqual([2]);
    s.kv.delete("x");
    expect(s.kv.get("x")).toBeUndefined();
    s.db.run("INSERT INTO kv (key, value) VALUES ('bad', '{nope')");
    expect(s.kv.get("bad")).toBeUndefined();
  });
});

describe("ItemsRepo", () => {
  it("creates collections and saves requests inside them", async () => {
    const s = await openLocalStore(null);
    const c1 = s.items.createCollection("First");
    const c2 = s.items.createCollection("Second");
    expect(c2.sortOrder).toBeGreaterThan(c1.sortOrder);

    const req: Item = {
      id: newId(),
      workspaceId: null,
      parentId: c1.id,
      kind: "request",
      name: "Get users",
      sortOrder: s.items.nextSortOrder(c1.id),
      request: newRequestDef({ url: "https://x.dev/users" }),
      version: 0,
      updatedAt: "",
      deleted: false,
    };
    s.items.save(req);
    expect(s.items.get(req.id)?.request?.url).toBe("https://x.dev/users");
    expect(s.items.nextSortOrder(c1.id)).toBe(req.sortOrder + 1);

    s.items.save({ ...req, name: "Renamed", description: "docs" });
    const loaded = s.items.get(req.id)!;
    expect(loaded.name).toBe("Renamed");
    expect(loaded.description).toBe("docs");
    expect(loaded.updatedAt).not.toBe("");
    expect(s.items.list().map((i) => i.name)).toEqual(["First", "Renamed", "Second"]);
    expect(
      s.db.get<{ dirty: number }>("SELECT dirty FROM items WHERE id = ?", [req.id])?.dirty,
    ).toBe(1);

    s.items.save({ ...loaded, deleted: true });
    expect(s.items.list().map((i) => i.name)).toEqual(["First", "Second"]);
    expect(s.items.get(req.id)?.deleted).toBe(true);
    expect(s.items.get(newId())).toBeUndefined();
  });

  it("enforces parent rules", async () => {
    const s = await openLocalStore(null);
    const c = s.items.createCollection("C");
    const base = {
      workspaceId: null,
      sortOrder: 1,
      version: 0,
      updatedAt: "",
      deleted: false,
    } as const;
    expect(() =>
      s.items.save({ ...base, id: newId(), parentId: c.id, kind: "collection", name: "x" }),
    ).toThrow(/can't have a parent/);
    expect(() =>
      s.items.save({ ...base, id: newId(), parentId: null, kind: "request", name: "x" }),
    ).toThrow(/needs a parent/);
    expect(() =>
      s.items.save({ ...base, id: newId(), parentId: newId(), kind: "folder", name: "x" }),
    ).toThrow(/existing collection or folder/);
    const r = s.items.save({
      ...base,
      id: newId(),
      parentId: c.id,
      kind: "request",
      name: "r",
      request: newRequestDef(),
    });
    expect(() =>
      s.items.save({ ...base, id: newId(), parentId: r.id, kind: "request", name: "x" }),
    ).toThrow(/existing collection or folder/);
    expect(() =>
      s.items.save({ ...base, id: newId(), parentId: null, kind: "collection", name: "" }),
    ).toThrow();
  });
});

describe("HistoryRepo", () => {
  it("adds, lists newest first, searches and clears", async () => {
    const s = await openLocalStore(null);
    s.history.add(
      newRequestDef({ url: "https://x.dev/users" }),
      result({ request: { method: "GET", url: "https://x.dev/users", headers: [] } }),
    );
    s.history.add(
      newRequestDef({ method: "POST", url: "https://x.dev/orders_100%" }),
      result({ request: { method: "POST", url: "https://x.dev/orders_100%", headers: [] } }),
    );
    const all = s.history.list();
    expect(all.map((h) => h.method)).toEqual(["POST", "GET"]);
    expect(all[1]).toMatchObject({ status: 200, durationMs: 13, url: "https://x.dev/users" });
    expect(s.history.list({ query: "users" }).map((h) => h.url)).toEqual(["https://x.dev/users"]);
    expect(s.history.list({ query: "post" })).toHaveLength(1);
    expect(s.history.list({ query: "_100%" })).toHaveLength(1);
    expect(s.history.list({ query: "%" })).toHaveLength(1);
    expect(s.history.list({ method: "GET" })).toHaveLength(1);
    expect(s.history.list({ limit: 1 })).toHaveLength(1);

    const entry = s.history.get(all[0]!.id)!;
    expect(entry.request.method).toBe("POST");
    expect(Buffer.from(entry.result.response!.bodyBase64, "base64").toString()).toBe("hello");
    expect(s.history.get(newId())).toBeUndefined();

    s.history.clear();
    expect(s.history.count()).toBe(0);
  });

  it("stores failed executions without a response", async () => {
    const s = await openLocalStore(null);
    const failed = result({ ok: false, error: { code: "ECONNREFUSED", message: "no" } });
    delete failed.response;
    delete failed.timing;
    const h = s.history.add(newRequestDef({ url: "http://127.0.0.1:1" }), failed);
    expect(h).toMatchObject({ status: null, durationMs: null });
  });

  it("keeps only the newest entries", async () => {
    const s = await openLocalStore(null);
    for (let i = 0; i < 8; i++) {
      s.history.add(
        newRequestDef({ url: `https://x.dev/${i}` }),
        result({ request: { method: "GET", url: `https://x.dev/${i}`, headers: [] } }),
        5,
      );
    }
    expect(s.history.count()).toBe(5);
    expect(s.history.list().map((h) => h.url.split("/").pop())).toEqual(["7", "6", "5", "4", "3"]);
  });

  it("caps stored bodies at 1 MB", async () => {
    const s = await openLocalStore(null);
    const big = Buffer.alloc(HISTORY_BODY_BYTES + 10, "a").toString("base64");
    const r = result();
    r.response!.bodyBase64 = big;
    const h = s.history.add(newRequestDef(), r);
    const entry = s.history.get(h.id)!;
    expect(entry.result.bodyCutForHistory).toBe(true);
    expect(Buffer.from(entry.result.response!.bodyBase64, "base64").length).toBe(
      HISTORY_BODY_BYTES,
    );
  });
});
