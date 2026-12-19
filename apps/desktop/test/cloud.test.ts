import { afterAll, beforeAll, describe, expect, it } from "vitest";
type FastifyInstance = Awaited<ReturnType<typeof buildApp>>;
import { MemoryRepository } from "@dispatch/server/src/db/memory.js";
import { buildApp } from "@dispatch/server/src/app.js";
import { testAuth } from "@dispatch/server/test/helpers.js";
import { newId, type Item } from "@dispatch/shared";
import type { CloudEvents } from "../src/main/cloud/service";
import { CloudService, parseInviteToken } from "../src/main/cloud/service";
import { createHttpApi } from "../src/main/cloud/api-client";
import type { AuthService, AuthUser, RealtimeService } from "../src/main/cloud/auth";
import { CONFLICT_SUFFIX } from "../src/main/sync/engine";
import { openStore } from "./sync-helpers";

let app: FastifyInstance;
let repo: MemoryRepository;
let baseUrl: string;
let sign: Awaited<ReturnType<typeof testAuth>>["sign"];

beforeAll(async () => {
  repo = new MemoryRepository();
  const auth = await testAuth();
  sign = auth.sign;
  app = await buildApp({
    repo,
    verify: auth.verify,
    version: "test",
    inviteBaseUrl: "dispatch://invite",
    production: false,
    logger: false,
    rateLimitPerMinute: 10_000,
    inviteRateLimitPerMinute: 10_000,
  });
  baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });
});

afterAll(async () => {
  await app.close();
});

const accounts = new Map<string, string>();

/** Sign-in state we control, standing in for Supabase. */
class FakeAuth implements AuthService {
  current: AuthUser | null = null;
  private listeners = new Set<(u: AuthUser | null) => void>();
  ready = async (): Promise<void> => {};
  user = (): AuthUser | null => this.current;
  accessToken = async (): Promise<string | null> => (this.current ? sign(this.current) : null);
  signIn = async (email: string): Promise<void> => {
    // One account per email, like Supabase.
    const id = accounts.get(email) ?? repo.addUser(email).id;
    accounts.set(email, id);
    this.set({ id, email });
  };
  signUp = async (): Promise<{ needsConfirmation: boolean }> => ({ needsConfirmation: true });
  sendCode = async (): Promise<void> => {};
  verifyCode = async (): Promise<void> => {};
  signOut = async (): Promise<void> => this.set(null);
  onChange = (cb: (u: AuthUser | null) => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  set(user: AuthUser | null): void {
    this.current = user;
    for (const cb of this.listeners) cb(user);
  }
}

class FakeRealtime implements RealtimeService {
  watched: string[][] = [];
  private onEvent: ((ws: string) => void) | null = null;
  watch = (ids: string[], onEvent: (ws: string) => void): void => {
    this.watched.push([...ids].sort());
    this.onEvent = onEvent;
  };
  close = (): void => {
    this.onEvent = null;
  };
  fire(ws: string): void {
    this.onEvent?.(ws);
  }
}

async function device(doFetch: typeof fetch = fetch) {
  const store = await openStore();
  const auth = new FakeAuth();
  const realtime = new FakeRealtime();
  const events: { event: keyof CloudEvents; payload: unknown }[] = [];
  const cloud = new CloudService({
    store,
    auth,
    api: createHttpApi({ baseUrl, token: auth.accessToken, fetch: doFetch }),
    realtime,
    emit: (event, payload) => events.push({ event, payload }),
  });
  await cloud.init();
  const signIn = async (email: string) => {
    await auth.signIn(email);
    // Let the auth-change handler run.
    await cloud.refresh();
  };
  return { store, auth, realtime, cloud, events, signIn };
}

function email(name: string): string {
  return `${name}-${newId().slice(0, 8)}@x.test`;
}

describe("CloudService", () => {
  it("parses invite links", () => {
    const token = "a".repeat(43);
    expect(parseInviteToken(`dispatch://invite/${token}`)).toBe(token);
    expect(parseInviteToken(`  ${token}  `)).toBe(token);
    expect(parseInviteToken(`https://app.example.test/invite/${token}`)).toBe(token);
    expect(parseInviteToken("dispatch://invite/short")).toBeNull();
    expect(parseInviteToken(`dispatch://other/${token}`)).toBeNull();
    expect(parseInviteToken("not a link")).toBeNull();
  });

  it("shares a moved collection with an invited teammate, over HTTP", async () => {
    const riya = await device();
    const sam = await device();
    await riya.signIn(email("riya"));
    await sam.signIn(email("sam"));

    const state = await riya.cloud.createWorkspace("Team");
    const ws = state.activeId as string;
    expect(state.workspaces).toEqual([{ id: ws, name: "Team", role: "owner" }]);
    expect(riya.realtime.watched.at(-1)).toEqual([ws]);

    // A Personal collection moves into the workspace and syncs.
    const personal = riya.store.items.createCollection("Payments API", null);
    riya.store.items.save({
      id: newId(),
      workspaceId: null,
      parentId: personal.id,
      kind: "request",
      name: "Create charge",
      sortOrder: 1,
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    } as Item);
    riya.cloud.moveCollection(personal.id, ws);
    expect(riya.store.items.get(personal.id)).toMatchObject({ workspaceId: ws, version: 0 });
    await riya.cloud.engine.syncNow();
    expect(riya.cloud.engine.getStatus()).toMatchObject({ state: "synced", pending: 0 });

    const invite = await riya.cloud.createInvite(ws, sam.auth.current!.email, "editor");
    const joined = await sam.cloud.acceptInvite(invite.inviteUrl);
    expect(joined).toEqual({ ok: true, workspaceName: "Team" });
    expect(sam.cloud.state().activeId).toBe(ws);
    await sam.cloud.engine.syncNow();
    const samTree = sam.store.items
      .list()
      .filter((i) => i.workspaceId === ws)
      .map((i) => i.name);
    expect(samTree.sort()).toEqual(["Create charge", "Payments API"]);

    // Both edit the same request; the second to sync gets a conflict copy.
    const reqId = sam.store.items.list().find((i) => i.name === "Create charge")!.id;
    const edit = (s: typeof riya, name: string) =>
      s.store.items.save({ ...(s.store.items.get(reqId) as Item), name });
    edit(sam, "Create charge (v2)");
    edit(riya, "Create a charge");
    await sam.cloud.engine.syncNow();
    await riya.cloud.engine.syncNow();
    expect(riya.store.items.get(reqId)?.name).toBe("Create charge (v2)");
    expect(
      riya.store.items.list().some((i) => i.name === `Create a charge${CONFLICT_SUFFIX}`),
    ).toBe(true);
    expect(riya.events.some((e) => e.event === "sync:conflicts")).toBe(true);

    // A Realtime signal makes the other device pull.
    sam.realtime.fire(ws);
    await sam.cloud.engine.syncNow();
    expect(sam.store.items.list().some((i) => i.name === `Create a charge${CONFLICT_SUFFIX}`)).toBe(
      true,
    );

    // Removed from the workspace: its data leaves the device.
    await riya.cloud.removeMember(ws, sam.auth.current!.id);
    await sam.cloud.refresh();
    expect(sam.store.items.list().filter((i) => i.workspaceId === ws)).toEqual([]);
    expect(sam.cloud.state()).toMatchObject({ activeId: null, workspaces: [] });
  });

  it("loads workspaces once a sleeping server wakes up after sign-in", async () => {
    const address = email("sleepy");
    const first = await device();
    await first.signIn(address);
    const ws = (await first.cloud.createWorkspace("Team")).activeId as string;
    first.store.items.createCollection("Payments API", ws);
    await first.cloud.engine.syncNow();

    let asleep = true;
    const second = await device((...args) =>
      asleep ? Promise.resolve(new Response("Bad Gateway", { status: 502 })) : fetch(...args),
    );
    await second.cloud.signIn(address, "password");
    await second.cloud.engine.syncNow();
    expect(second.cloud.state().workspaces).toEqual([]);
    expect(second.cloud.engine.getStatus()).toMatchObject({ state: "error", lastSyncedAt: null });

    asleep = false;
    await second.cloud.engine.syncNow();
    expect(second.cloud.state().workspaces).toEqual([{ id: ws, name: "Team", role: "owner" }]);
    expect(second.store.items.list().map((i) => i.name)).toEqual(["Payments API"]);
    expect(second.cloud.engine.getStatus().state).toBe("synced");
    expect(second.events.some((e) => e.event === "workspaces:changed")).toBe(true);
  });

  it("keeps viewers from editing workspace data", async () => {
    const owner = await device();
    const viewer = await device();
    await owner.signIn(email("owner"));
    await viewer.signIn(email("viewer"));
    const ws = (await owner.cloud.createWorkspace("Read only")).activeId as string;
    const invite = await owner.cloud.createInvite(ws, viewer.auth.current!.email, "viewer");
    await viewer.cloud.acceptInvite(invite.token);
    expect(() => viewer.cloud.assertCanEdit(ws)).toThrow(/view-only/);
    expect(() => viewer.cloud.assertCanEdit(null)).not.toThrow();
    expect(() => viewer.cloud.assertCanEdit(newId())).toThrow(/not signed in/);
  });

  it("accepts an invite opened while signed out right after sign-in", async () => {
    const owner = await device();
    const guest = await device();
    await owner.signIn(email("owner"));
    const ws = (await owner.cloud.createWorkspace("Later")).activeId as string;
    const guestEmail = email("guest");
    const invite = await owner.cloud.createInvite(ws, guestEmail, "editor");

    const early = await guest.cloud.acceptInvite(invite.inviteUrl);
    expect(early.ok).toBe(false);
    expect(guest.cloud.state().pendingInvite).toBe(true);
    await guest.auth.signIn(guestEmail);
    // The auth change runs sign-in, which accepts the pending invite.
    await expect.poll(() => guest.cloud.state().activeId).toBe(ws);
    expect(
      guest.events.some((e) => e.event === "invite:result" && (e.payload as { ok: boolean }).ok),
    ).toBe(true);
  });

  it("forgets another account's workspaces when a different user signs in", async () => {
    const d = await device();
    await d.signIn(email("first"));
    const ws = (await d.cloud.createWorkspace("First's")).activeId as string;
    d.store.items.createCollection("Private to first", ws);
    await d.cloud.engine.syncNow();
    await d.cloud.signOut();
    expect(d.cloud.state()).toMatchObject({ user: null, activeId: null, workspaces: [] });
    expect(d.cloud.engine.getStatus().state).toBe("signed-out");

    await d.signIn(email("second"));
    expect(d.store.items.list().filter((i) => i.workspaceId === ws)).toEqual([]);
  });

  it("keeps the same user's unsynced work across sign-out and sign-in", async () => {
    const d = await device();
    const who = email("same");
    await d.signIn(who);
    const ws = (await d.cloud.createWorkspace("Mine")).activeId as string;
    await d.cloud.signOut();
    d.store.items.createCollection("Offline edit", ws);
    await d.auth.signIn(who);
    await expect.poll(() => d.cloud.state().workspaces.length).toBe(1);
    await d.cloud.engine.syncNow();
    expect(d.store.items.list().find((i) => i.name === "Offline edit")?.version).toBe(1);
  });

  it("is local-only without a configured project", async () => {
    const store = await openStore();
    const cloud = new CloudService({
      store,
      auth: null,
      api: null,
      realtime: null,
      emit: () => {},
    });
    await cloud.init();
    expect(cloud.state()).toMatchObject({ configured: false, user: null });
    expect(await cloud.acceptInvite(`dispatch://invite/${"b".repeat(43)}`)).toEqual({
      ok: false,
      message: "Sync isn't set up in this build.",
    });
  });
});
