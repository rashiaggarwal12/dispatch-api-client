import {
  newId,
  newRequestDef,
  type Item,
  type PullQuery,
  type PushRequest,
} from "@dispatch/shared";
import { MemoryRepository } from "@dispatch/server/src/db/memory.js";
import { pull as serverPull } from "@dispatch/server/src/sync/pull.js";
import { push as serverPush } from "@dispatch/server/src/sync/push.js";
import type { Encryptor } from "../src/main/secrets";
import { openLocalStore, type LocalStore } from "../src/main/store";
import type { SyncApi } from "../src/main/sync/engine";

export const fakeEncryptor: Encryptor = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(Buffer.from(`enc:${plain}`, "utf8").map((b) => b ^ 0x5a)),
  decryptString: (blob) =>
    Buffer.from(blob.map((b) => b ^ 0x5a))
      .toString("utf8")
      .slice(4),
};

export function openStore(): Promise<LocalStore> {
  return openLocalStore(null, fakeEncryptor);
}

/**
 * The real server push/pull logic on an in-memory repository, standing in for the HTTP API.
 * Every call is logged, and `beforePush` can interfere mid-push.
 */
export class FakeServer {
  readonly repo = new MemoryRepository();
  readonly log: string[] = [];
  readonly pushes: PushRequest[] = [];
  beforePush: (() => void) | null = null;
  fail: Error | null = null;

  user(email: string): { id: string; email: string } {
    const p = this.repo.addUser(email);
    return { id: p.id, email: p.email };
  }

  async workspace(owner: { id: string }, name = "Team"): Promise<string> {
    return (await this.repo.createWorkspace(name, owner.id)).id;
  }

  async addMember(
    workspaceId: string,
    userId: string,
    email: string,
    role: "editor" | "viewer",
  ): Promise<void> {
    const token = `tok-${newId()}`;
    await this.repo.createInvite({
      token,
      workspaceId,
      email,
      role,
      createdBy: userId,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      acceptedAt: null,
    });
    await this.repo.acceptInvite(token, userId, new Date().toISOString());
  }

  api(user: { id: string; email: string }): SyncApi {
    return {
      push: async (req) => {
        this.log.push(`push:${req.workspaceId}`);
        if (this.fail) throw this.fail;
        this.pushes.push(structuredClone(req));
        this.beforePush?.();
        return serverPush(this.repo, user, req);
      },
      pull: async (q: PullQuery) => {
        this.log.push(`pull:${q.workspaceId}`);
        if (this.fail) throw this.fail;
        return serverPull(this.repo, user, q);
      },
    };
  }

  /** Everything the server holds for a workspace, as JSON. */
  async dump(workspaceId: string, as: { id: string; email: string }): Promise<string> {
    return JSON.stringify(await serverPull(this.repo, as, { workspaceId, since: 0, limit: 1000 }));
  }
}

/** A workspace collection with one request in it, saved locally. */
export function seedCollection(
  store: LocalStore,
  workspaceId: string,
  name = "Users API",
): { collection: Item; request: Item } {
  const collection = store.items.createCollection(name, workspaceId);
  const request = store.items.save({
    id: newId(),
    workspaceId,
    parentId: collection.id,
    kind: "request",
    name: "List users",
    sortOrder: 1,
    request: newRequestDef({ url: "https://api.example.test/users" }),
    version: 0,
    updatedAt: new Date().toISOString(),
    deleted: false,
  });
  return { collection, request };
}
