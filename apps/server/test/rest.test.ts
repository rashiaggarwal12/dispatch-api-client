import { describe, expect, it } from "vitest";
import { newId } from "@dispatch/shared";
import { safeUrl, toErrorBody } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { setup } from "./helpers.js";

describe("health, auth and errors", () => {
  it("answers /health without a token", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", version: "9.9.9" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("rejects missing, malformed, expired and foreign tokens", async () => {
    const { app, sign } = await setup();
    const user = { id: newId(), email: "a@x.test" };
    const cases: [string | undefined, RegExp][] = [
      [undefined, /Sign in/],
      ["Token abc", /Bearer/],
      ["Bearer not.a.jwt", /invalid/],
      [`Bearer ${await sign(user, { expiresIn: "-1m" })}`, /expired/],
      [`Bearer ${await sign(user, { issuer: "https://evil.test/auth/v1" })}`, /invalid/],
      [`Bearer ${await sign(user, { audience: "anon" })}`, /invalid/],
    ];
    for (const [authorization, message] of cases) {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/me",
        ...(authorization ? { headers: { authorization } } : {}),
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe("UNAUTHENTICATED");
      expect(res.json().error.message).toMatch(message);
    }
  });

  it("uses the error format for validation, unknown routes and bad JSON", async () => {
    const { app, user } = await setup();
    const ada = await user("ada@x.test");
    const bad = await ada.call("POST", "/api/v1/workspaces", { name: "" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "name: name must be 1–100 characters",
        field: "name",
      },
    });
    const missing = await app.inject({ method: "GET", url: "/api/v1/nope" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe("NOT_FOUND");
    const json = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: { authorization: `Bearer ${ada.token}`, "content-type": "application/json" },
      payload: "{nope",
    });
    expect(json.statusCode).toBe(400);
    expect(json.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("maps unknown errors to INTERNAL without details and hides invite tokens in logs", () => {
    expect(toErrorBody(new Error("db password is hunter2"))).toEqual({
      status: 500,
      body: { error: { code: "INTERNAL", message: "Something went wrong on the server." } },
    });
    expect(safeUrl("/api/v1/invites/abc123/accept")).toBe("/api/v1/invites/:token/accept");
  });

  it("rejects bodies over 2 MB, and push bodies over 5 MB", async () => {
    const { user } = await setup();
    const ada = await user("ada@x.test");
    const big = await ada.call("PATCH", "/api/v1/me", { displayName: "x".repeat(3 * 1024 * 1024) });
    expect(big.statusCode).toBe(400);
    expect(big.json().error.message).toMatch(/too large/);
    const push = await ada.call("POST", "/api/v1/sync/push", {
      workspaceId: newId(),
      changes: [],
      pad: "x".repeat(3 * 1024 * 1024),
    });
    // Over 2 MB is fine for push; it fails validation (no changes), not the size limit.
    expect(push.json().error.message).not.toMatch(/too large/);
  });

  it("rate limits per user, and invites more tightly", async () => {
    const { user } = await setup({ rateLimitPerMinute: 3, inviteRateLimitPerMinute: 1 });
    const ada = await user("ada@x.test");
    const bob = await user("bob@x.test");
    for (let i = 0; i < 3; i++) expect((await ada.call("GET", "/api/v1/me")).statusCode).toBe(200);
    const limited = await ada.call("GET", "/api/v1/me");
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe("RATE_LIMITED");
    expect((await bob.call("GET", "/api/v1/me")).statusCode).toBe(200);

    const ws = (await bob.call("POST", "/api/v1/workspaces", { name: "W" })).json();
    const invite = { email: "c@x.test", role: "viewer" };
    expect((await bob.call("POST", `/api/v1/workspaces/${ws.id}/invites`, invite)).statusCode).toBe(
      201,
    );
    expect((await bob.call("POST", `/api/v1/workspaces/${ws.id}/invites`, invite)).statusCode).toBe(
      429,
    );
  });

  it("serves the OpenAPI document and the docs page", async () => {
    const { app } = await setup();
    const spec = await app.inject({ method: "GET", url: "/docs/json" });
    expect(spec.statusCode).toBe(200);
    const doc = spec.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        "/api/v1/health",
        "/api/v1/me",
        "/api/v1/sync/push",
        "/api/v1/sync/pull",
      ]),
    );
    // Zod schemas come through as JSON Schema, not empty objects.
    const create = doc.paths["/api/v1/workspaces"].post;
    expect(create.requestBody.content["application/json"].schema).toMatchObject({
      type: "object",
      properties: { name: { type: "string", minLength: 1, maxLength: 100 } },
      required: ["name"],
    });
    const pull = doc.paths["/api/v1/sync/pull"].get;
    expect(pull.parameters.map((p: { name: string }) => p.name)).toEqual(
      expect.arrayContaining(["workspaceId", "since"]),
    );
    const page = await app.inject({ method: "GET", url: "/docs/" });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toMatch(/html/);
  });

  it("reports missing configuration readably", () => {
    expect(() => loadConfig({ SUPABASE_URL: "" })).toThrow(/SUPABASE_URL[\s\S]*DATABASE_URL/);
    expect(
      loadConfig({ SUPABASE_URL: "https://p.supabase.co", DATABASE_URL: "postgres://x" }),
    ).toMatchObject({
      PORT: 4000,
      NODE_ENV: "development",
      APP_INVITE_BASE_URL: "dispatch://invite",
    });
  });
});

describe("me and workspaces", () => {
  it("returns and updates the profile with memberships", async () => {
    const { user } = await setup();
    const ada = await user("ada.l@x.test");
    const me = await ada.call("GET", "/api/v1/me");
    expect(me.json()).toMatchObject({
      id: ada.id,
      displayName: "ada.l",
      email: "ada.l@x.test",
      workspaces: [],
    });
    await ada.call("POST", "/api/v1/workspaces", { name: "Team" });
    const updated = await ada.call("PATCH", "/api/v1/me", { displayName: "  Ada  " });
    expect(updated.json()).toMatchObject({
      displayName: "Ada",
      workspaces: [{ name: "Team", role: "owner" }],
    });
  });

  it("creates, lists, renames and deletes workspaces with owner checks", async () => {
    const { user } = await setup();
    const ada = await user("ada@x.test");
    const bob = await user("bob@x.test");
    const created = await ada.call("POST", "/api/v1/workspaces", { name: "Team" });
    expect(created.statusCode).toBe(201);
    const ws = created.json();
    expect(ws).toMatchObject({ name: "Team", ownerId: ada.id, role: "owner" });
    expect((await ada.call("GET", "/api/v1/workspaces")).json()).toHaveLength(1);
    expect((await bob.call("GET", "/api/v1/workspaces")).json()).toEqual([]);

    // Non-members can't tell the workspace exists.
    const peek = await bob.call("PATCH", `/api/v1/workspaces/${ws.id}`, { name: "Mine" });
    expect(peek.statusCode).toBe(404);

    const renamed = await ada.call("PATCH", `/api/v1/workspaces/${ws.id}`, { name: "Renamed" });
    expect(renamed.json().name).toBe("Renamed");
    expect((await ada.call("DELETE", `/api/v1/workspaces/${ws.id}`)).statusCode).toBe(204);
    expect((await ada.call("GET", "/api/v1/workspaces")).json()).toEqual([]);
    expect((await ada.call("DELETE", `/api/v1/workspaces/${ws.id}`)).statusCode).toBe(404);
    expect((await ada.call("DELETE", "/api/v1/workspaces/not-a-uuid")).statusCode).toBe(400);
  });
});

describe("invites and members", () => {
  async function team() {
    const ctx = await setup();
    const owner = await ctx.user("owner@x.test");
    const editor = await ctx.user("Editor@X.test");
    const outsider = await ctx.user("out@x.test");
    const ws = (await owner.call("POST", "/api/v1/workspaces", { name: "Team" })).json();
    const invite = (
      await owner.call("POST", `/api/v1/workspaces/${ws.id}/invites`, {
        email: "editor@x.test",
        role: "editor",
      })
    ).json();
    return { ...ctx, owner, editor, outsider, ws, invite };
  }

  it("creates a 7-day invite link that only the invited email can accept, once", async () => {
    const { owner, editor, outsider, ws, invite } = await team();
    expect(invite.inviteUrl).toBe(`dispatch://invite/${invite.token}`);
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const days = (new Date(invite.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);

    const wrong = await outsider.call("POST", `/api/v1/invites/${invite.token}/accept`);
    expect(wrong.statusCode).toBe(403);
    const ok = await editor.call("POST", `/api/v1/invites/${invite.token}/accept`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ workspaceId: ws.id, userId: editor.id, role: "editor" });
    const again = await editor.call("POST", `/api/v1/invites/${invite.token}/accept`);
    expect(again.statusCode).toBe(409);
    expect((await editor.call("POST", `/api/v1/invites/${"x".repeat(43)}/accept`)).statusCode).toBe(
      404,
    );

    // Only owners invite.
    const denied = await editor.call("POST", `/api/v1/workspaces/${ws.id}/invites`, {
      email: "z@x.test",
      role: "viewer",
    });
    expect(denied.statusCode).toBe(403);
    // Owner role can't be handed out through an invite.
    const ownerInvite = await owner.call("POST", `/api/v1/workspaces/${ws.id}/invites`, {
      email: "z@x.test",
      role: "owner",
    });
    expect(ownerInvite.statusCode).toBe(400);
  });

  it("refuses expired invites", async () => {
    const { repo, owner, editor, ws } = await team();
    await repo.createInvite({
      token: "expired-token-0123456789",
      workspaceId: ws.id,
      email: "editor@x.test",
      role: "viewer",
      createdBy: owner.id,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
      acceptedAt: null,
    });
    const res = await editor.call("POST", "/api/v1/invites/expired-token-0123456789/accept");
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/expired/);
  });

  it("changes roles and removes members with the right permissions", async () => {
    const { owner, editor, outsider, ws, invite } = await team();
    await editor.call("POST", `/api/v1/invites/${invite.token}/accept`);
    const base = `/api/v1/workspaces/${ws.id}/members`;

    expect((await editor.call("PATCH", `${base}/${owner.id}`, { role: "viewer" })).statusCode).toBe(
      403,
    );
    const demoteSelf = await owner.call("PATCH", `${base}/${owner.id}`, { role: "editor" });
    expect(demoteSelf.statusCode).toBe(403);
    expect(demoteSelf.json().error.message).toMatch(/demote themselves/);
    const viewer = await owner.call("PATCH", `${base}/${editor.id}`, { role: "viewer" });
    expect(viewer.json().role).toBe("viewer");
    expect(
      (await owner.call("PATCH", `${base}/${outsider.id}`, { role: "viewer" })).statusCode,
    ).toBe(404);

    // The only owner can't leave; members can.
    const lastOwner = await owner.call("DELETE", `${base}/${owner.id}`);
    expect(lastOwner.statusCode).toBe(409);
    expect((await editor.call("DELETE", `${base}/${owner.id}`)).statusCode).toBe(403);
    expect((await editor.call("DELETE", `${base}/${editor.id}`)).statusCode).toBe(204);
    expect((await editor.call("GET", "/api/v1/workspaces")).json()).toEqual([]);
    expect((await owner.call("DELETE", `${base}/${editor.id}`)).statusCode).toBe(404);
  });

  it("lets an owner leave once there is another owner", async () => {
    const { owner, editor, ws, invite } = await team();
    await editor.call("POST", `/api/v1/invites/${invite.token}/accept`);
    const base = `/api/v1/workspaces/${ws.id}/members`;
    await owner.call("PATCH", `${base}/${editor.id}`, { role: "owner" });
    expect((await owner.call("DELETE", `${base}/${owner.id}`)).statusCode).toBe(204);
    expect((await editor.call("GET", "/api/v1/workspaces")).json()[0].role).toBe("owner");
  });
});
