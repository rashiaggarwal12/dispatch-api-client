import { describeSync } from "../../src/renderer/src/store/useSyncStore";
import { describe, expect, it } from "vitest";
import { MASK, newId, newKeyValue, newRequestDef, type Item } from "@dispatch/shared";
import { errorMessage } from "../../src/renderer/src/lib/errors";
import { matchScore } from "../../src/renderer/src/lib/match";
import { dropTarget } from "../../src/renderer/src/lib/tree";
import {
  ancestors,
  buildContext,
  describeVariables,
  resolveForSnippet,
  unresolvedIn,
} from "../../src/renderer/src/lib/variables";
import { graphqlErrors } from "../../src/renderer/src/features/response/body";

function item(kind: Item["kind"], name: string, parentId: string | null, sortOrder: number): Item {
  return {
    id: newId(),
    workspaceId: null,
    parentId,
    kind,
    name,
    sortOrder,
    ...(kind === "request" ? { request: newRequestDef() } : {}),
    version: 0,
    updatedAt: "",
    deleted: false,
  };
}

function tree() {
  const c1 = item("collection", "C1", null, 1);
  const c2 = item("collection", "C2", null, 2);
  const f = item("folder", "F", c1.id, 1);
  const r1 = item("request", "R1", c1.id, 2);
  const r2 = item("request", "R2", c1.id, 3);
  const inner = item("request", "Inner", f.id, 1);
  return { c1, c2, f, r1, r2, inner, all: [c1, c2, f, r1, r2, inner] };
}

describe("dropTarget", () => {
  it("places items before, after and inside", () => {
    const t = tree();
    expect(dropTarget(t.all, t.r2, { targetId: t.r1.id, where: "before" })).toEqual({
      parentId: t.c1.id,
      beforeId: t.r1.id,
    });
    expect(dropTarget(t.all, t.f, { targetId: t.r1.id, where: "after" })).toEqual({
      parentId: t.c1.id,
      beforeId: t.r2.id,
    });
    expect(dropTarget(t.all, t.f, { targetId: t.r2.id, where: "after" })).toEqual({
      parentId: t.c1.id,
      beforeId: null,
    });
    expect(dropTarget(t.all, t.r1, { targetId: t.c2.id, where: "inside" })).toEqual({
      parentId: t.c2.id,
      beforeId: null,
    });
    expect(dropTarget(t.all, t.c2, { targetId: t.c1.id, where: "before" })).toEqual({
      parentId: null,
      beforeId: t.c1.id,
    });
  });

  it("rejects impossible drops", () => {
    const t = tree();
    expect(dropTarget(t.all, t.r1, { targetId: t.r1.id, where: "before" })).toBeNull();
    expect(dropTarget(t.all, t.r1, { targetId: t.r2.id, where: "inside" })).toBeNull();
    expect(dropTarget(t.all, t.r1, { targetId: t.c1.id, where: "before" })).toBeNull();
    expect(dropTarget(t.all, t.c2, { targetId: t.c1.id, where: "inside" })).toBeNull();
    expect(dropTarget(t.all, t.f, { targetId: t.inner.id, where: "before" })).toBeNull();
    expect(dropTarget(t.all, t.r1, { targetId: newId(), where: "before" })).toBeNull();
  });
});

describe("variable helpers", () => {
  const env = (name: string, vars: { key: string; value: string; secret?: boolean }[]) => ({
    id: newId(),
    name,
    variables: vars.map((v) => ({ ...newKeyValue(v.key, v.value), secret: v.secret ?? false })),
  });

  it("builds scopes in send order and describes values with secrets masked", () => {
    const t = tree();
    const c1 = { ...t.c1, variables: [newKeyValue("host", "collection.test")] };
    const items = [c1, ...t.all.slice(1)];
    const dev = env("Dev", [{ key: "token", value: "tok-1234", secret: true }]);
    const globals = env("Globals", [
      { key: "host", value: "globals.test" },
      { key: "g", value: "1" },
    ]);
    const ctx = buildContext(
      items,
      t.inner.id,
      { environments: [dev, globals] },
      dev.id,
      globals.id,
    );
    expect(ctx.scopes.map((s) => s.name)).toEqual(["Dev", "C1", "Globals"]);
    expect(ancestors(items, t.inner.id).map((i) => i.name)).toEqual(["F", "C1"]);

    const text = describeVariables("{{host}}/{{token}}/{{missing}}/{{$uuid}}/{{host}}", ctx);
    expect(text.split("\n")).toEqual([
      "host = collection.test  (C1)",
      `token = ${MASK}  (Dev)`,
      "missing: not defined",
      "$uuid: generated when sent",
    ]);
    expect(unresolvedIn(newRequestDef({ url: "{{host}}/{{nope}}" }), ctx)).toEqual(["nope"]);
  });

  it("resolves a snippet with inherited auth and collects every secret", () => {
    const t = tree();
    const c1 = { ...t.c1, auth: { type: "basic" as const, username: "u", password: "{{pw}}" } };
    const items = [c1, ...t.all.slice(1)];
    const dev = env("Dev", [{ key: "pw", value: "hunter22", secret: true }]);
    const ctx = buildContext(items, t.r1.id, { environments: [dev] }, dev.id, null);
    const out = resolveForSnippet(
      newRequestDef({ url: "https://x.test", auth: { type: "inherit" } }),
      ctx,
      ancestors(items, t.r1.id),
    );
    expect(out.parentAuths).toEqual([{ type: "basic", username: "u", password: "hunter22" }]);
    expect(out.secrets).toEqual(["hunter22"]);
  });
});

describe("small helpers", () => {
  it("strips Electron's remote-method prefix from errors", () => {
    expect(errorMessage(new Error("Error invoking remote method 'items:move': Error: Nope."))).toBe(
      "Nope.",
    );
    expect(errorMessage(new Error("Error invoking remote method 'x': UserFacingError: Bad"))).toBe(
      "Bad",
    );
    expect(errorMessage("plain")).toBe("plain");
  });

  it("matches every word and ranks earlier word starts first", () => {
    expect(matchScore("GET List users", "users")).toBe(1);
    expect(matchScore("GET List users", "get list")).toBe(1);
    expect(matchScore("GET List users", "sers")).toBe(2);
    expect(matchScore("GET List users", "orders")).toBeNull();
  });

  it("reads GraphQL errors from a response body", () => {
    expect(
      graphqlErrors({ data: null, errors: [{ message: "Boom", path: ["user", 0] }, { x: 1 }] }),
    ).toEqual([{ message: "Boom", path: "user.0" }]);
    expect(graphqlErrors({ errors: "nope" })).toEqual([]);
    expect(graphqlErrors([1])).toEqual([]);
    expect(graphqlErrors(null)).toEqual([]);
  });
});

describe("describeSync", () => {
  const base = { lastSyncedAt: null, pending: 0, message: null };
  const now = Date.parse("2026-01-01T12:00:00Z");
  it.each([
    [{ ...base, state: "signed-out" }, "Local only"],
    [{ ...base, state: "offline" }, "Offline"],
    [{ ...base, state: "offline", pending: 3 }, "Offline · 3 changes pending"],
    [{ ...base, state: "syncing" }, "Syncing…"],
    [{ ...base, state: "error", message: "x" }, "Sync error"],
    [{ ...base, state: "synced", pending: 1 }, "1 change pending"],
    [{ ...base, state: "synced", lastSyncedAt: "2026-01-01T11:59:50Z" }, "Synced just now"],
    [{ ...base, state: "synced", lastSyncedAt: "2026-01-01T11:58:00Z" }, "Synced 2 min ago"],
    [{ ...base, state: "synced", lastSyncedAt: "2026-01-01T09:00:00Z" }, "Synced 3 h ago"],
  ] as const)("%o → %s", (status, text) => {
    expect(describeSync(status, now)).toBe(text);
  });
});
