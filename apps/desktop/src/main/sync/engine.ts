import {
  MAX_PUSH_CHANGES,
  newId,
  type Item,
  type PullQuery,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type ServerRow,
} from "@dispatch/shared";
import type { ConflictCopy, Role, SyncStatus } from "../../common/cloud";
import type { LocalStore } from "../store";
import { stableStringify, SyncStore, type PendingChange } from "./local";

export const CONFLICT_SUFFIX = " (conflict copy)";
export const RECOVERED_COLLECTION = "Conflict copies";
export const PERIODIC_SYNC_MS = 60_000;
/** After a failed sync, retry after 5 s, doubling each time, up to 5 minutes. */
export const RETRY_BASE_MS = 5_000;
export const RETRY_MAX_MS = 5 * 60_000;

export function retryDelay(failures: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS);
}
export const LOCAL_EDIT_DEBOUNCE_MS = 2_000;

/** What the engine needs from the API. */
export type SyncApi = {
  push: (req: PushRequest) => Promise<PushResponse>;
  pull: (q: PullQuery) => Promise<PullResponse>;
};

/** Thrown by the API client when the server can't be reached at all. */
export class OfflineError extends Error {
  constructor(message = "The sync server can't be reached.") {
    super(message);
    this.name = "OfflineError";
  }
}

export type SyncTarget = { id: string; name: string; role: Role };

export type SyncEngineDeps = {
  store: LocalStore;
  /** The API to use, or null when signed out. */
  api: () => SyncApi | null;
  /** The workspaces the user belongs to. */
  workspaces: () => SyncTarget[];
  /** Runs before each sync. If it fails, the sync fails and is retried. */
  prepare?: () => Promise<void>;
  onStatus?: (status: SyncStatus) => void;
  /** Pulled rows or conflict copies changed local data. */
  onRemoteChanges?: (workspaceIds: string[]) => void;
  onConflicts?: (copies: ConflictCopy[]) => void;
  logger?: { warn: (...args: unknown[]) => void };
  now?: () => Date;
};

/**
 * Keeps local workspaces in step with the server: pull first, then push. Local edits are never
 * lost: when the server has moved on, its version wins and the local one is kept as a
 * "(conflict copy)" next to it.
 */
export class SyncEngine {
  readonly local: SyncStore;
  private status: SyncStatus = {
    state: "signed-out",
    lastSyncedAt: null,
    pending: 0,
    message: null,
  };
  private running: Promise<void> | null = null;
  /** What the next run should cover: every workspace, or just these. */
  private queued: "all" | Set<string> | null = null;
  /** Workspaces with local edits waiting for the debounce. */
  private edited = new Set<string>();
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** Failed syncs in a row, for the retry backoff. */
  private failures = 0;

  constructor(private readonly deps: SyncEngineDeps) {
    this.local = new SyncStore(deps.store);
  }

  getStatus(): SyncStatus {
    return { ...this.status };
  }

  private setStatus(next: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...next };
    this.deps.onStatus?.(this.getStatus());
  }

  private pendingCount(): number {
    return this.local.pendingCount(this.deps.workspaces().map((w) => w.id));
  }

  /** Sync every 60 s, and once now. */
  start(): void {
    this.stop();
    this.interval = setInterval(() => void this.syncNow(), PERIODIC_SYNC_MS);
    this.interval.unref?.();
    void this.syncNow();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    if (this.debounce) clearTimeout(this.debounce);
    this.clearRetry();
    this.interval = null;
    this.debounce = null;
    this.failures = 0;
  }

  private clearRetry(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
  }

  private scheduleRetry(): void {
    this.clearRetry();
    this.failures += 1;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.syncNow();
    }, retryDelay(this.failures));
    this.retry.unref?.();
  }

  /** A local edit happened (in `workspaceId`, if known): sync 2 s after the last one. */
  notifyLocalChange(workspaceId?: string): void {
    if (!this.deps.api()) return;
    this.setStatus({ pending: this.pendingCount() });
    this.edited.add(workspaceId ?? "*");
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      const edited = this.edited;
      this.edited = new Set();
      if (edited.has("*")) void this.syncNow();
      else for (const ws of edited) void this.syncNow(ws);
    }, LOCAL_EDIT_DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  /** The user signed out: nothing to sync until they sign in again. */
  signedOut(): void {
    this.stop();
    this.setStatus({ state: "signed-out", pending: 0, message: null, lastSyncedAt: null });
  }

  /**
   * Sync every workspace now, or only `workspaceId` (a Realtime signal or a local edit there).
   * Calls made while a sync is running are folded into one more run after it, so a signal
   * during a sync is never missed.
   */
  syncNow(workspaceId?: string): Promise<void> {
    if (!workspaceId || this.queued === "all") {
      this.queued = "all";
    } else {
      const set = this.queued ?? new Set<string>();
      set.add(workspaceId);
      this.queued = set;
    }
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        while (this.queued) {
          const target = this.queued;
          this.queued = null;
          await this.runOnce(target);
        }
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runOnce(target: "all" | Set<string>): Promise<void> {
    const api = this.deps.api();
    if (!api) {
      this.setStatus({ state: "signed-out", pending: 0, message: null });
      return;
    }
    this.setStatus({ state: "syncing", pending: this.pendingCount(), message: null });
    const changed = new Set<string>();
    const conflicts: ConflictCopy[] = [];
    try {
      await this.deps.prepare?.();
      const workspaces = this.deps.workspaces().filter((w) => target === "all" || target.has(w.id));
      for (const ws of workspaces) {
        if (await this.pull(api, ws.id)) changed.add(ws.id);
        if (ws.role === "viewer") continue;
        const copies = await this.push(api, ws.id);
        if (copies.length > 0) changed.add(ws.id);
        conflicts.push(...copies);
      }
      this.failures = 0;
      this.clearRetry();
      this.setStatus({
        state: "synced",
        lastSyncedAt: (this.deps.now?.() ?? new Date()).toISOString(),
        pending: this.pendingCount(),
        message: null,
      });
    } catch (err) {
      const offline = err instanceof OfflineError;
      if (!offline) this.deps.logger?.warn("sync failed", (err as Error).message);
      this.setStatus({
        state: offline ? "offline" : "error",
        pending: this.pendingCount(),
        message: offline ? null : (err as Error).message,
      });
      if (this.deps.api()) this.scheduleRetry();
    } finally {
      if (changed.size > 0) this.deps.onRemoteChanges?.([...changed]);
      if (conflicts.length > 0) this.deps.onConflicts?.(conflicts);
    }
  }

  /** Pull everything newer than the last seen seq. Returns whether local data changed. */
  private async pull(api: SyncApi, workspaceId: string): Promise<boolean> {
    let changed = false;
    for (;;) {
      const since = this.local.lastSeq(workspaceId);
      const page = await api.pull({ workspaceId, since, limit: 1000 });
      this.deps.store.db.transaction(() => {
        for (const row of page.changes) {
          if (this.local.applyPulled(row)) changed = true;
        }
        this.local.setLastSeq(workspaceId, Math.max(since, page.nextSince));
      });
      if (!page.hasMore || page.nextSince <= since) return changed;
    }
  }

  /** Push dirty rows in batches of 500, settling conflicts. Returns the conflict copies made. */
  private async push(api: SyncApi, workspaceId: string): Promise<ConflictCopy[]> {
    const copies: ConflictCopy[] = this.rescueOrphans(workspaceId);
    // Each round pushes what's dirty; conflict copies are new dirty rows for the next round.
    for (let round = 0; round < 20; round++) {
      const pending = this.local.pending(workspaceId);
      if (pending.length === 0) break;
      for (let i = 0; i < pending.length; i += MAX_PUSH_CHANGES) {
        const batch = pending.slice(i, i + MAX_PUSH_CHANGES);
        const res = await api.push({ workspaceId, changes: batch.map((p) => p.change) });
        const byId = new Map(batch.map((p) => [`${p.change.entity}:${p.change.id}`, p]));
        this.deps.store.db.transaction(() => {
          for (const a of res.applied) {
            const p = byId.get(`${a.entity}:${a.id}`);
            if (p) this.local.markPushed(a.entity, a.id, a.version, p.updatedAt);
          }
          for (const c of res.conflicts) {
            const p = byId.get(`${c.entity}:${c.id}`);
            const copy = this.resolveConflict(c.server, p);
            if (copy) copies.push(copy);
          }
        });
      }
    }
    return copies;
  }

  /**
   * Server wins: overwrite the local row. If the local edit differs from the server's row, keep
   * it as a new "(conflict copy)" row so no work is lost.
   */
  private resolveConflict(
    server: ServerRow,
    pending: PendingChange | undefined,
  ): ConflictCopy | null {
    const before = this.local.syncedForm(server.entity, server.id);
    const localItem = server.entity === "item" ? this.deps.store.items.get(server.id) : undefined;
    const localEnv =
      server.entity === "environment" ? this.deps.store.environments.get(server.id) : undefined;
    this.local.overwrite(server);
    if (!before || !pending || before.deleted) return null;
    if (!server.deleted && before.data === stableStringify(server.data)) return null;

    if (server.entity === "environment" && localEnv) {
      const name = `${localEnv.name}${CONFLICT_SUFFIX}`.slice(0, 200);
      const ids = new Map(localEnv.variables.map((v) => [v.id, newId()]));
      this.deps.store.environments.save({
        ...localEnv,
        id: newId(),
        name,
        variables: localEnv.variables.map((v) => ({ ...v, id: ids.get(v.id) as string })),
        version: 0,
        deleted: false,
      });
      return { entity: "environment", name: localEnv.name, copyName: name };
    }
    if (server.entity === "item" && localItem) {
      const name = `${localItem.name}${CONFLICT_SUFFIX}`.slice(0, 200);
      const parentId = localItem.kind === "collection" ? null : this.liveParent(localItem);
      this.deps.store.items.save({
        ...localItem,
        id: newId(),
        name,
        parentId,
        sortOrder: localItem.sortOrder + 0.5,
        version: 0,
        deleted: false,
      });
      return { entity: "item", name: localItem.name, copyName: name };
    }
    return null;
  }

  /**
   * Local edits inside a folder or collection that was deleted remotely (the pull just applied
   * the tombstone) can't be pushed there. Each one is saved as a conflict copy in the nearest
   * folder that still exists, and the original follows the remote delete.
   */
  private rescueOrphans(workspaceId: string): ConflictCopy[] {
    const items = this.deps.store.items;
    const copies: ConflictCopy[] = [];
    const moved = new Map<string, string>();
    this.deps.store.db.transaction(() => {
      for (let pass = 0; pass < 50; pass++) {
        const orphans = this.local.dirtyOrphans(workspaceId);
        if (orphans.length === 0) break;
        for (const id of orphans) {
          const item = items.get(id);
          if (!item || item.deleted || !item.parentId) continue;
          const name = item.name.endsWith(CONFLICT_SUFFIX)
            ? item.name
            : `${item.name}${CONFLICT_SUFFIX}`.slice(0, 200);
          const copyId = newId();
          items.save({
            ...item,
            id: copyId,
            name,
            parentId: moved.get(item.parentId) ?? this.liveParent(item),
            version: 0,
            deleted: false,
          });
          moved.set(item.id, copyId);
          // The original goes the way of its parent: a tombstone (or nothing, if never pushed).
          this.local.markDeleted(item.id);
          copies.push({ entity: "item", name: item.name, copyName: name });
        }
      }
    });
    return copies;
  }

  /**
   * Where a conflict copy of a folder or request goes: its parent, or the nearest ancestor that
   * still exists; if the whole branch was deleted, a "Conflict copies" collection.
   */
  private liveParent(item: Item): string {
    const items = this.deps.store.items;
    const seen = new Set<string>();
    let id = item.parentId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const parent = items.get(id);
      if (!parent) break;
      if (!parent.deleted) return parent.id;
      id = parent.parentId;
    }
    const workspaceId = item.workspaceId;
    const existing = items.children(null, workspaceId).find((c) => c.name === RECOVERED_COLLECTION);
    return (existing ?? items.createCollection(RECOVERED_COLLECTION, workspaceId)).id;
  }
}
