import { describe, expect, it, vi } from "vitest";
import { newId, newRequestDef } from "@dispatch/shared";
import { IPC } from "../src/common/ipc";
import type { CloudService } from "../src/main/cloud/service";
import { HttpEngine } from "../src/main/http/engine";
import { registerIpcHandlers, type Dialogs } from "../src/main/ipc";
import { createRegistrar, IpcValidationError, type IpcEventLike } from "../src/main/ipc/validated";
import { openLocalStore } from "../src/main/store";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

const EDIT_WS = newId();
const VIEW_WS = newId();

/** IPC handlers with a stand-in CloudService: an editor in one workspace, a viewer in another. */
async function setup(active: string | null = EDIT_WS) {
  const handlers = new Map<string, Listener>();
  const logger = { warn: vi.fn() };
  const handle = createRegistrar(
    { handle: (ch: string, fn: Listener) => void handlers.set(ch, fn) },
    { isTrustedSender: () => true, logger },
  );
  const store = await openLocalStore(null);
  const notifyLocalChange = vi.fn();
  const signIn = vi.fn(async () => ({}));
  const cloud = {
    activeId: () => active,
    assertCanEdit: (ws: string | null) => {
      if (ws === VIEW_WS) throw new Error("You have view-only access to this workspace.");
    },
    engine: { notifyLocalChange, getStatus: () => ({ state: "synced" }) },
    signIn,
    acceptInvite: vi.fn(async () => ({ ok: true, workspaceName: "Team" })),
  } as unknown as CloudService;
  const dialogs = {} as Dialogs;
  registerIpcHandlers(handle, {
    engine: new HttpEngine({ version: "0" }),
    store,
    dialogs,
    appInfo: { version: "0", platform: "test" },
    logger,
    cloud,
  });
  const invoke = (ch: string, payload?: unknown) =>
    Promise.resolve(handlers.get(ch)!({ senderFrame: { url: "app://x" } }, payload));
  return { invoke, store, notifyLocalChange, signIn, logger };
}

describe("workspace-aware IPC", () => {
  it("creates collections and environments in the active workspace and triggers a sync", async () => {
    const { invoke, store, notifyLocalChange } = await setup();
    const col = (await invoke(IPC.itemsCreateCollection, { name: "Shared" })) as {
      workspaceId: string;
    };
    expect(col.workspaceId).toBe(EDIT_WS);
    const env = (await invoke(IPC.environmentsCreate, { name: "Staging" })) as {
      workspaceId: string;
    };
    expect(env.workspaceId).toBe(EDIT_WS);
    expect(notifyLocalChange).toHaveBeenCalledTimes(2);
    expect(store.items.children(null, null)).toEqual([]);
  });

  it("keeps Personal edits local", async () => {
    const { invoke, notifyLocalChange } = await setup(null);
    const col = (await invoke(IPC.itemsCreateCollection, { name: "Mine" })) as {
      workspaceId: string | null;
    };
    expect(col.workspaceId).toBeNull();
    expect(notifyLocalChange).not.toHaveBeenCalled();
  });

  it("refuses edits in a view-only workspace", async () => {
    const { invoke, store } = await setup(VIEW_WS);
    await expect(invoke(IPC.itemsCreateCollection, { name: "Nope" })).rejects.toThrow(/view-only/);
    const col = store.items.createCollection("Theirs", VIEW_WS);
    await expect(invoke(IPC.itemsDelete, { id: col.id })).rejects.toThrow(/view-only/);
    await expect(
      invoke(IPC.itemsCreate, {
        parentId: col.id,
        kind: "request",
        name: "x",
        request: newRequestDef(),
      }),
    ).rejects.toThrow(/view-only/);
    await expect(
      invoke(IPC.importText, { text: '{"info":{"name":"x"},"item":[]}' }),
    ).rejects.toThrow(/view-only/);
    expect(store.items.get(col.id)?.deleted).toBe(false);
  });

  it("puts children in their parent's workspace whatever the renderer sends", async () => {
    const { invoke, store } = await setup();
    const col = store.items.createCollection("Shared", EDIT_WS);
    const saved = (await invoke(IPC.itemsSave, {
      id: newId(),
      workspaceId: null,
      parentId: col.id,
      kind: "request",
      name: "Child",
      sortOrder: 1,
      request: newRequestDef(),
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    })) as { workspaceId: string };
    expect(saved.workspaceId).toBe(EDIT_WS);
  });

  it("validates auth and workspace input", async () => {
    const { invoke, signIn } = await setup();
    await expect(
      invoke(IPC.authSignIn, { email: "not-an-email", password: "x" }),
    ).rejects.toBeInstanceOf(IpcValidationError);
    await expect(
      invoke(IPC.authSignUp, { email: "a@x.test", password: "short" }),
    ).rejects.toBeInstanceOf(IpcValidationError);
    await expect(invoke(IPC.workspacesCreate, { name: "  " })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
    await expect(
      invoke(IPC.workspacesInvite, { workspaceId: EDIT_WS, email: "a@x.test", role: "owner" }),
    ).rejects.toBeInstanceOf(IpcValidationError);
    await expect(invoke(IPC.workspacesSetActive, { id: "nope" })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
    await invoke(IPC.authSignIn, { email: " Ada@X.Test ", password: "pw" });
    expect(signIn).toHaveBeenCalledWith("ada@x.test", "pw");
  });

  it("doesn't log passwords from rejected input", async () => {
    const { invoke, logger } = await setup();
    await expect(
      invoke(IPC.authSignIn, { email: "bad", password: "hunter2-password" }),
    ).rejects.toThrow();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("hunter2");
  });
});

describe("local-only IPC", () => {
  it("reports signed out and refuses cloud calls without a cloud service", async () => {
    const handlers = new Map<string, Listener>();
    const handle = createRegistrar(
      { handle: (ch: string, fn: Listener) => void handlers.set(ch, fn) },
      { isTrustedSender: () => true, logger: { warn: vi.fn() } },
    );
    registerIpcHandlers(handle, {
      engine: new HttpEngine({ version: "0" }),
      store: await openLocalStore(null),
      dialogs: {} as Dialogs,
      appInfo: { version: "0", platform: "test" },
    });
    const invoke = (ch: string, payload?: unknown) =>
      Promise.resolve(handlers.get(ch)!({ senderFrame: { url: "x" } }, payload));
    await expect(invoke(IPC.workspacesState)).resolves.toMatchObject({
      configured: false,
      user: null,
    });
    await expect(invoke(IPC.syncStatus)).resolves.toMatchObject({ state: "signed-out" });
    await expect(invoke(IPC.workspacesRefresh)).rejects.toThrow(/isn't set up/);
  });
});
