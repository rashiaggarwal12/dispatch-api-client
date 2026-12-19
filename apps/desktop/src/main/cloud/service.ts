import type { LocalStore } from "../store";
import type {
  CloudState,
  ConflictCopy,
  InviteInfo,
  InviteResult,
  Role,
  SyncStatus,
  WorkspaceOverview,
} from "../../common/cloud";
import { SyncEngine, type SyncTarget } from "../sync/engine";
import type { CloudApi, MeResponse } from "./api-client";
import type { AuthService, AuthUser, RealtimeService } from "./auth";

const ME_KEY = "cloud-me";
const USER_KEY = "cloud-user-id";
const ACTIVE_KEY = "active-workspace-id";
const INVITE_RE = /^[A-Za-z0-9_-]{20,128}$/;

export type CloudEvents = {
  "workspaces:changed": CloudState;
  "auth:changed": CloudState;
  "sync:status": SyncStatus;
  "remote:updated": { workspaceIds: string[] };
  "sync:conflicts": { copies: ConflictCopy[] };
  "invite:result": InviteResult;
};

export type CloudDeps = {
  store: LocalStore;
  /** Null when sync isn't configured in this build. */
  auth: AuthService | null;
  api: CloudApi | null;
  realtime: RealtimeService | null;
  emit: <K extends keyof CloudEvents>(event: K, payload: CloudEvents[K]) => void;
  logger?: { warn: (...args: unknown[]) => void; info?: (...args: unknown[]) => void };
};

const OVERVIEW_QUERY = /* GraphQL */ `
  query Overview($id: ID!) {
    workspace(id: $id) {
      id
      name
      myRole
      members {
        role
        joinedAt
        user {
          id
          displayName
          email
        }
      }
      activity(limit: 30) {
        id
        summary
        createdAt
        actor {
          displayName
        }
      }
      stats {
        collections
        requests
        environments
        members
      }
    }
  }
`;

/** Pull the token out of a `dispatch://invite/<token>` link (or a bare token). */
export function parseInviteToken(input: string): string | null {
  const text = input.trim();
  if (INVITE_RE.test(text)) return text;
  try {
    const url = new URL(text);
    const parts = `${url.host}${url.pathname}`.split("/").filter(Boolean);
    const token = parts.at(-1) ?? "";
    return parts.includes("invite") && INVITE_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * Accounts, workspaces, sync and invites. Everything here is optional: signed out (or in a build
 * without a Supabase project) the app keeps working on local data only.
 */
export class CloudService {
  readonly engine: SyncEngine;
  private me: MeResponse | null;
  /** Whether the workspace list has been loaded from the server since signing in. */
  private loaded = false;
  private pendingInvite: string | null = null;
  private applied: { id: string; done: Promise<void> } | null = null;

  constructor(private readonly deps: CloudDeps) {
    this.me = deps.store.kv.get<MeResponse>(ME_KEY) ?? null;
    this.engine = new SyncEngine({
      store: deps.store,
      api: () => (deps.auth?.user() && deps.api ? deps.api : null),
      workspaces: () => this.syncTargets(),
      // Loading the list at sign-in can fail (a sleeping server answers 502), so sync tries again.
      prepare: async () => {
        if (!this.loaded) await this.refresh();
      },
      onStatus: (s) => deps.emit("sync:status", s),
      onRemoteChanges: (ids) => deps.emit("remote:updated", { workspaceIds: ids }),
      onConflicts: (copies) => deps.emit("sync:conflicts", { copies }),
      ...(deps.logger ? { logger: deps.logger } : {}),
    });
    deps.store.environments.scope = this.activeId();
  }

  private get api(): CloudApi {
    if (!this.deps.api || !this.deps.auth) throw new Error("Sync isn't set up in this build.");
    if (!this.deps.auth.user()) throw new Error("Sign in first.");
    return this.deps.api;
  }

  private syncTargets(): SyncTarget[] {
    if (!this.deps.auth?.user()) return [];
    return (this.me?.workspaces ?? []).map((w) => ({ id: w.id, name: w.name, role: w.role }));
  }

  /** Load the saved session and start syncing if signed in. */
  async init(): Promise<void> {
    const auth = this.deps.auth;
    if (!auth) return;
    await auth.ready();
    auth.onChange((user) => void this.onAuthChange(user));
    const user = auth.user();
    if (user) await this.signedIn(user);
    else this.signedOutLocally();
  }

  private async onAuthChange(user: AuthUser | null): Promise<void> {
    if (user) await this.signedIn(user);
    else this.signedOutLocally();
    this.deps.emit("auth:changed", this.state());
  }

  /** Apply a sign-in once per user, however many times it's reported. */
  private signedIn(user: AuthUser): Promise<void> {
    if (this.applied?.id === user.id) return this.applied.done;
    const done = this.applySignIn(user);
    this.applied = { id: user.id, done };
    return done;
  }

  private async applySignIn(user: AuthUser): Promise<void> {
    const store = this.deps.store;
    this.loaded = false;
    // Another account's workspaces never stay on the device.
    if (store.kv.get<string>(USER_KEY) !== user.id) {
      for (const ws of this.engine.local.workspacesOnDevice()) this.engine.local.purgeWorkspace(ws);
      store.kv.delete(ME_KEY);
      this.me = null;
      this.setActiveScope(null);
      store.kv.set(USER_KEY, user.id);
    }
    await this.refresh().catch((err: Error) =>
      this.deps.logger?.warn("cloud: refresh failed", err.message),
    );
    this.engine.start();
    if (this.pendingInvite) {
      const token = this.pendingInvite;
      this.pendingInvite = null;
      await this.acceptAndReport(token);
    }
  }

  private signedOutLocally(): void {
    this.applied = null;
    this.engine.signedOut();
    this.deps.realtime?.close();
    this.setActiveScope(null);
    this.emitWorkspaces();
  }

  state(): CloudState {
    const user = this.deps.auth?.user() ?? null;
    const me = user && this.me?.id === user.id ? this.me : null;
    return {
      configured: this.deps.auth !== null,
      user: user
        ? {
            id: user.id,
            email: user.email,
            displayName: me?.displayName ?? user.email.split("@")[0] ?? "",
          }
        : null,
      workspaces: me ? me.workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role })) : [],
      activeId: this.activeId(),
      pendingInvite: this.pendingInvite !== null,
    };
  }

  private emitWorkspaces(): void {
    this.deps.emit("workspaces:changed", this.state());
  }

  /** The active workspace, if the signed-in user still belongs to it. */
  activeId(): string | null {
    const id = this.deps.store.kv.get<string>(ACTIVE_KEY) ?? null;
    if (!id || !this.deps.auth?.user()) return null;
    return this.me?.workspaces.some((w) => w.id === id) ? id : null;
  }

  private setActiveScope(id: string | null): void {
    if (id) this.deps.store.kv.set(ACTIVE_KEY, id);
    else this.deps.store.kv.delete(ACTIVE_KEY);
    this.deps.store.environments.scope = id;
  }

  setActive(id: string | null): CloudState {
    if (id !== null && !this.me?.workspaces.some((w) => w.id === id)) {
      throw new Error("You're not a member of that workspace.");
    }
    this.setActiveScope(id);
    this.emitWorkspaces();
    return this.state();
  }

  roleIn(workspaceId: string): Role | null {
    if (!this.deps.auth?.user()) return null;
    return this.me?.workspaces.find((w) => w.id === workspaceId)?.role ?? null;
  }

  /** Personal data is always editable; workspace data needs the editor or owner role. */
  assertCanEdit(workspaceId: string | null): void {
    if (workspaceId === null) return;
    const role = this.roleIn(workspaceId);
    if (!role) throw new Error("You're not signed in to this workspace.");
    if (role === "viewer") throw new Error("You have view-only access to this workspace.");
  }

  /** Reload the profile and memberships, and forget workspaces the user has left. */
  async refresh(): Promise<CloudState> {
    const me = await this.api.me();
    this.me = me;
    this.loaded = true;
    this.deps.store.kv.set(ME_KEY, me);
    const member = new Set(me.workspaces.map((w) => w.id));
    for (const ws of this.engine.local.workspacesOnDevice()) {
      if (!member.has(ws)) this.engine.local.purgeWorkspace(ws);
    }
    if (!this.activeId()) this.setActiveScope(null);
    this.deps.store.environments.scope = this.activeId();
    this.deps.realtime?.watch([...member], (ws) => void this.engine.syncNow(ws));
    this.emitWorkspaces();
    return this.state();
  }

  async signIn(email: string, password: string): Promise<CloudState> {
    await this.authOrThrow().signIn(email, password);
    await this.afterAuth();
    return this.state();
  }

  async signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }> {
    const result = await this.authOrThrow().signUp(email, password);
    if (!result.needsConfirmation) await this.afterAuth();
    return result;
  }

  async sendCode(email: string): Promise<void> {
    await this.authOrThrow().sendCode(email);
  }

  async verifyCode(email: string, code: string): Promise<CloudState> {
    await this.authOrThrow().verifyCode(email, code);
    await this.afterAuth();
    return this.state();
  }

  async signOut(): Promise<CloudState> {
    await this.authOrThrow().signOut();
    this.signedOutLocally();
    return this.state();
  }

  /** Auth changes also arrive through onChange; make sure sign-in is fully applied first. */
  private async afterAuth(): Promise<void> {
    const user = this.deps.auth?.user();
    if (user) await this.signedIn(user);
  }

  private authOrThrow(): AuthService {
    if (!this.deps.auth) throw new Error("Sync isn't set up in this build.");
    return this.deps.auth;
  }

  async createWorkspace(name: string): Promise<CloudState> {
    const ws = await this.api.createWorkspace(name);
    await this.refresh();
    return this.setActive(ws.id);
  }

  async renameWorkspace(id: string, name: string): Promise<CloudState> {
    await this.api.renameWorkspace(id, name);
    return this.refresh();
  }

  async deleteWorkspace(id: string): Promise<CloudState> {
    await this.api.deleteWorkspace(id);
    return this.refresh();
  }

  createInvite(workspaceId: string, email: string, role: "editor" | "viewer"): Promise<InviteInfo> {
    return this.api.createInvite(workspaceId, email, role);
  }

  async setMemberRole(workspaceId: string, userId: string, role: Role): Promise<void> {
    await this.api.setMemberRole(workspaceId, userId, role);
    if (userId === this.deps.auth?.user()?.id) await this.refresh();
  }

  async removeMember(workspaceId: string, userId: string): Promise<CloudState> {
    await this.api.removeMember(workspaceId, userId);
    return this.refresh();
  }

  async overview(workspaceId: string): Promise<WorkspaceOverview> {
    const data = await this.api.graphql<{
      workspace:
        | (Omit<WorkspaceOverview, "myRole" | "members"> & {
            myRole: string;
            members: (Omit<WorkspaceOverview["members"][number], "role"> & { role: string })[];
          })
        | null;
    }>(OVERVIEW_QUERY, { id: workspaceId });
    if (!data.workspace)
      throw new Error("That workspace doesn't exist or you're no longer a member.");
    const w = data.workspace;
    return {
      ...w,
      myRole: w.myRole.toLowerCase() as Role,
      members: w.members.map((m) => ({ ...m, role: m.role.toLowerCase() as Role })),
    };
  }

  /** Move a Personal collection into a workspace; it's uploaded on the next sync. */
  moveCollection(collectionId: string, workspaceId: string): void {
    this.assertCanEdit(workspaceId);
    this.deps.store.items.moveToWorkspace(collectionId, workspaceId);
    this.engine.notifyLocalChange(workspaceId);
  }

  /**
   * Accept an invite from a link the user pasted or the OS opened (`dispatch://invite/<token>`).
   * The outcome is returned and also sent as an `invite:result` event.
   */
  async acceptInvite(linkOrToken: string): Promise<InviteResult> {
    const fail = (message: string): InviteResult => {
      const result: InviteResult = { ok: false, message };
      this.deps.emit("invite:result", result);
      return result;
    };
    const token = parseInviteToken(linkOrToken);
    if (!token) return fail("That doesn't look like a Dispatch invite link.");
    if (!this.deps.auth) return fail("Sync isn't set up in this build.");
    if (!this.deps.auth.user()) {
      this.pendingInvite = token;
      this.emitWorkspaces();
      return fail("Sign in to join the workspace. The invite is accepted right after.");
    }
    return this.acceptAndReport(token);
  }

  private async acceptAndReport(token: string): Promise<InviteResult> {
    try {
      const member = await this.api.acceptInvite(token);
      await this.refresh();
      this.setActive(member.workspaceId);
      void this.engine.syncNow();
      const name =
        this.me?.workspaces.find((w) => w.id === member.workspaceId)?.name ?? "the workspace";
      const result: InviteResult = { ok: true, workspaceName: name };
      this.deps.emit("invite:result", result);
      return result;
    } catch (err) {
      const result: InviteResult = { ok: false, message: (err as Error).message };
      this.deps.emit("invite:result", result);
      return result;
    }
  }
}
