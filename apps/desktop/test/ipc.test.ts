import { describe, expect, it, vi } from "vitest";
import { MASK, newId, newRequestDef, type ExecutionResult } from "@dispatch/shared";
import { IPC, isEventName } from "../src/common/ipc";
import { registerIpcHandlers, SESSION_KEY, type Dialogs } from "../src/main/ipc";
import { openLocalStore } from "../src/main/store";
import { createRegistrar, IpcValidationError, type IpcEventLike } from "../src/main/ipc/validated";
import { HttpEngine } from "../src/main/http/engine";
import { DEFAULT_APP_SETTINGS } from "../src/common/settings";
import { SETTINGS_KEY } from "../src/main/settings";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

async function setup(executeResult: Partial<ExecutionResult> = {}) {
  const handlers = new Map<string, Listener>();
  const logger = { warn: vi.fn() };
  const ipcMain = { handle: (ch: string, fn: Listener) => void handlers.set(ch, fn) };
  const handle = createRegistrar(ipcMain, {
    isTrustedSender: (url) => url === "app://trusted",
    logger,
  });
  const engine = new HttpEngine({ version: "0.0.0" });
  const execute = vi.spyOn(engine, "execute").mockImplementation(async (executionId, def) => ({
    executionId,
    ok: true,
    request: {
      method: def.method,
      url: def.url,
      headers: [["Authorization", "Bearer s3cret"]],
      bodyPreview: "token=s3cret",
    },
    assertions: [],
    unresolvedVariables: [],
    ...executeResult,
  }));
  const store = await openLocalStore(null);
  const dialogs: Dialogs = {
    pickFile: vi.fn(async () => ({ path: "C:/f.txt", name: "f.txt", sizeBytes: 3 })),
    saveFile: vi.fn(async () => true),
    openText: vi.fn(async () => null),
    saveText: vi.fn(async () => true),
  };
  registerIpcHandlers(handle, {
    engine,
    store,
    dialogs,
    appInfo: { version: "0.0.0", platform: "test" },
    logger,
  });
  const invoke = (ch: string, payload?: unknown, url = "app://trusted") =>
    Promise.resolve(handlers.get(ch)!({ senderFrame: { url } }, payload));
  return { invoke, logger, execute, handlers, store, dialogs };
}

describe("IPC validation", () => {
  it("registers every channel", async () => {
    const { handlers } = await setup();
    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC).sort());
  });

  it("passes valid input to the handler", async () => {
    const { invoke, execute } = await setup();
    const input = { executionId: newId(), request: newRequestDef({ url: "http://x.dev" }) };
    await expect(invoke(IPC.httpSend, input)).resolves.toMatchObject({ ok: true });
    expect(execute).toHaveBeenCalledWith(input.executionId, input.request, { parentAuths: [] });
  });

  it.each([
    ["no payload", undefined],
    ["a string", "GET http://x"],
    ["a bad execution id", { executionId: "1", request: newRequestDef() }],
    ["a bad method", { executionId: newId(), request: { ...newRequestDef(), method: "HACK" } }],
    ["a missing request", { executionId: newId() }],
  ])("rejects %s and logs without the payload", async (_name, payload) => {
    const { invoke, logger, execute } = await setup();
    await expect(invoke(IPC.httpSend, payload)).rejects.toBeInstanceOf(IpcValidationError);
    expect(execute).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).not.toContain("HACK");
    expect(logged).not.toContain("GET http://x");
  });

  it("rejects bad cancel input", async () => {
    const { invoke } = await setup();
    await expect(invoke(IPC.httpCancel, { executionId: 42 })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
    await expect(invoke(IPC.httpCancel, { executionId: newId() })).resolves.toBe(false);
  });

  it("refuses calls from untrusted frames", async () => {
    const { invoke, execute } = await setup();
    const input = { executionId: newId(), request: newRequestDef() };
    await expect(invoke(IPC.httpSend, input, "https://evil.example")).rejects.toThrow(
      "Untrusted sender",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("only knows the fixed event names", () => {
    expect(isEventName("sync:status")).toBe(true);
    expect(isEventName("http:send")).toBe(false);
    expect(isEventName(5)).toBe(false);
  });
});

describe("IPC store handlers", () => {
  it("records each send in history with secrets masked", async () => {
    const { invoke, store } = await setup();
    const request = newRequestDef({
      url: "http://x.dev/a",
      auth: { type: "bearer", token: "s3cret" },
    });
    await invoke(IPC.httpSend, { executionId: newId(), request });
    const [summary] = store.history.list();
    expect(summary).toMatchObject({ method: "GET", url: "http://x.dev/a" });
    const entry = store.history.get(summary!.id)!;
    expect(entry.request.auth).toEqual({ type: "bearer", token: MASK });
    expect(entry.result.request.headers).toEqual([["Authorization", MASK]]);
    expect(entry.result.request.bodyPreview).toBe(`token=${MASK}`);
    expect(JSON.stringify(entry)).not.toContain("s3cret");
  });

  it("masks inherited auth from the request's collection", async () => {
    const { invoke, store, execute } = await setup();
    const c = store.items.createCollection("C");
    store.items.save({ ...c, auth: { type: "bearer", token: "s3cret" } });
    const item = store.items.save({
      id: newId(),
      workspaceId: null,
      parentId: c.id,
      kind: "request",
      name: "r",
      sortOrder: 1,
      request: newRequestDef({ auth: { type: "inherit" } }),
      version: 0,
      updatedAt: "",
      deleted: false,
    });
    await invoke(IPC.httpSend, { executionId: newId(), request: item.request, itemId: item.id });
    expect(execute.mock.calls[0]![2]).toEqual({
      parentAuths: [{ type: "bearer", token: "s3cret" }],
    });
    expect(JSON.stringify(store.history.get(store.history.list()[0]!.id))).not.toContain("s3cret");
  });

  it("does not record cancelled requests", async () => {
    const { invoke, store } = await setup({ ok: false, cancelled: true });
    await invoke(IPC.httpSend, {
      executionId: newId(),
      request: newRequestDef({ url: "http://x" }),
    });
    expect(store.history.count()).toBe(0);
  });

  it("still returns the result when history can't be written", async () => {
    const { invoke, store, logger } = await setup();
    vi.spyOn(store.history, "add").mockImplementation(() => {
      throw new Error("disk full");
    });
    await expect(
      invoke(IPC.httpSend, { executionId: newId(), request: newRequestDef({ url: "http://x" }) }),
    ).resolves.toMatchObject({ ok: true });
    expect(logger.warn).toHaveBeenCalledWith("history: could not save entry", "Error");
  });

  it("lists, gets and clears history", async () => {
    const { invoke } = await setup();
    await invoke(IPC.httpSend, {
      executionId: newId(),
      request: newRequestDef({ url: "http://a" }),
    });
    const list = (await invoke(IPC.historyList, { query: "a" })) as { id: string }[];
    expect(list).toHaveLength(1);
    await expect(invoke(IPC.historyList)).resolves.toHaveLength(1);
    await expect(invoke(IPC.historyGet, { id: list[0]!.id })).resolves.toMatchObject({
      url: "http://a",
    });
    await expect(invoke(IPC.historyGet, { id: newId() })).resolves.toBeNull();
    await invoke(IPC.historyClear);
    await expect(invoke(IPC.historyList)).resolves.toEqual([]);
    await expect(invoke(IPC.historyList, { limit: 0 })).rejects.toBeInstanceOf(IpcValidationError);
  });

  it("creates collections and saves items, rejecting invalid ones", async () => {
    const { invoke } = await setup();
    const c = (await invoke(IPC.itemsCreateCollection, { name: " Mine " })) as { id: string };
    await expect(invoke(IPC.itemsGet, { id: c.id })).resolves.toMatchObject({ name: "Mine" });
    await expect(invoke(IPC.itemsList)).resolves.toHaveLength(1);
    await expect(invoke(IPC.itemsCreateCollection, { name: "  " })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
    await expect(
      invoke(IPC.itemsSave, { id: "not-a-uuid", kind: "request", name: "x" }),
    ).rejects.toBeInstanceOf(IpcValidationError);
    await expect(invoke(IPC.itemsGet, { id: newId() })).resolves.toBeNull();
  });

  it("saves and restores the tab session, ignoring a corrupt one", async () => {
    const { invoke, store } = await setup();
    await expect(invoke(IPC.settingsGetSession)).resolves.toEqual({ tabs: [], activeTabId: null });
    const tab = {
      id: newId(),
      itemId: null,
      name: "Untitled",
      draft: newRequestDef(),
      dirty: true,
    };
    await invoke(IPC.settingsSaveSession, { tabs: [tab], activeTabId: tab.id });
    await expect(invoke(IPC.settingsGetSession)).resolves.toEqual({
      tabs: [tab],
      activeTabId: tab.id,
    });
    await expect(
      invoke(IPC.settingsSaveSession, { tabs: [{ ...tab, name: "" }], activeTabId: null }),
    ).rejects.toBeInstanceOf(IpcValidationError);
    store.kv.set(SESSION_KEY, { tabs: "broken" });
    await expect(invoke(IPC.settingsGetSession)).resolves.toEqual({ tabs: [], activeTabId: null });
  });

  it("reads and updates settings, trimming history when the limit drops", async () => {
    const { invoke, store } = await setup();
    await expect(invoke(IPC.settingsGet)).resolves.toEqual(DEFAULT_APP_SETTINGS);
    for (let i = 0; i < 12; i++) {
      await invoke(IPC.httpSend, {
        executionId: newId(),
        request: newRequestDef({ url: "http://x.dev" }),
      });
    }
    const next = await invoke(IPC.settingsUpdate, { theme: "light", historyLimit: 10 });
    expect(next).toMatchObject({ theme: "light", historyLimit: 10, fontSize: 14 });
    expect(store.history.list({ limit: 100 })).toHaveLength(10);
    await invoke(IPC.httpSend, {
      executionId: newId(),
      request: newRequestDef({ url: "http://x.dev" }),
    });
    expect(store.history.list({ limit: 100 })).toHaveLength(10);
    await expect(invoke(IPC.settingsGet)).resolves.toMatchObject({ theme: "light" });
  });

  it.each([
    ["an unknown theme", { theme: "neon" }],
    ["an unsupported font size", { fontSize: 17 }],
    ["a negative timeout", { defaultTimeoutMs: -1 }],
    ["an unknown key", { nodeIntegration: true }],
  ])("rejects settings with %s", async (_name, update) => {
    const { invoke } = await setup();
    await expect(invoke(IPC.settingsUpdate, update)).rejects.toBeInstanceOf(IpcValidationError);
  });

  it("falls back to defaults for stored settings that no longer validate", async () => {
    const { invoke, store } = await setup();
    store.kv.set(SETTINGS_KEY, { theme: "neon", fontSize: 16, historyLimit: "lots" });
    await expect(invoke(IPC.settingsGet)).resolves.toEqual({
      ...DEFAULT_APP_SETTINGS,
      fontSize: 16,
    });
  });

  it("has no update to install unless one has downloaded", async () => {
    const { invoke } = await setup();
    await expect(invoke(IPC.appPendingUpdate)).resolves.toBeNull();
    await expect(invoke(IPC.appInstallUpdate)).rejects.toThrow("No update is ready to install.");
  });

  it("goes through native dialogs for files", async () => {
    const { invoke, dialogs } = await setup();
    await expect(invoke(IPC.dialogPickFile)).resolves.toEqual({
      path: "C:/f.txt",
      name: "f.txt",
      sizeBytes: 3,
    });
    await expect(
      invoke(IPC.dialogSaveBody, { suggestedName: "r.json", bodyBase64: "aGk=" }),
    ).resolves.toBe(true);
    expect(dialogs.saveFile).toHaveBeenCalledWith("r.json", Buffer.from("hi"));
    await expect(invoke(IPC.dialogSaveBody, { suggestedName: 1 })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
  });

  it("saves run reports as CSV or JSON through a save dialog", async () => {
    const { invoke, dialogs } = await setup();
    const input = { suggestedName: "API run.csv", format: "csv", text: "a,b\r\n" };
    await expect(invoke(IPC.runnerExportReport, input)).resolves.toBe(true);
    expect(dialogs.saveText).toHaveBeenCalledWith("API run.csv", "a,b\r\n", "csv");
    await expect(
      invoke(IPC.runnerExportReport, { ...input, format: "xlsx" }),
    ).rejects.toBeInstanceOf(IpcValidationError);
  });
});

describe("IPC tree, environment and import handlers", () => {
  it.each([
    [IPC.itemsMove, { id: "x", parentId: null, beforeId: null }],
    [IPC.itemsCreate, { parentId: newId(), kind: "collection", name: "c" }],
    [IPC.itemsCreate, { parentId: newId(), kind: "folder", name: "" }],
    [IPC.environmentsSave, { id: newId(), name: "e", variables: "nope" }],
    [IPC.environmentsSetActive, { id: 3 }],
    [IPC.importText, { text: "" }],
    [IPC.exportCollection, { collectionId: newId(), format: "har" }],
    [IPC.httpCachedSchema, {}],
  ])("rejects bad input on %s", async (channel, payload) => {
    const { invoke } = await setup();
    await expect(invoke(channel, payload)).rejects.toBeInstanceOf(IpcValidationError);
  });

  it("creates, moves, duplicates and deletes items", async () => {
    const { invoke } = await setup();
    const c = (await invoke(IPC.itemsCreateCollection, { name: "C" })) as { id: string };
    const folder = (await invoke(IPC.itemsCreate, {
      parentId: c.id,
      kind: "folder",
      name: "F",
    })) as { id: string; auth: unknown };
    expect(folder.auth).toEqual({ type: "inherit" });
    await expect(
      invoke(IPC.itemsCreate, { parentId: c.id, kind: "request", name: "R" }),
    ).rejects.toThrow(/request details/);
    const req = (await invoke(IPC.itemsCreate, {
      parentId: c.id,
      kind: "request",
      name: "R",
      request: newRequestDef(),
    })) as { id: string };
    await invoke(IPC.itemsMove, { id: req.id, parentId: folder.id, beforeId: null });
    const copy = (await invoke(IPC.itemsDuplicate, { id: folder.id })) as { name: string };
    expect(copy.name).toBe("F copy");
    await expect(invoke(IPC.itemsDelete, { id: folder.id })).resolves.toBe(2);
    const names = ((await invoke(IPC.itemsList)) as { name: string }[]).map((i) => i.name);
    expect(names.sort()).toEqual(["C", "F copy", "R"]);
  });

  it("reports environment state and switches the active environment", async () => {
    const { invoke } = await setup();
    const env = (await invoke(IPC.environmentsCreate, { name: "Dev" })) as { id: string };
    await invoke(IPC.environmentsSetActive, { id: env.id });
    const state = (await invoke(IPC.environmentsState)) as {
      environments: { name: string }[];
      activeId: string;
      secretsPersistent: boolean;
    };
    expect(state.environments.map((e) => e.name)).toEqual(["Globals", "Dev"]);
    expect(state.activeId).toBe(env.id);
    expect(state.secretsPersistent).toBe(false);
    await invoke(IPC.environmentsDelete, { id: env.id });
    expect(((await invoke(IPC.environmentsState)) as { activeId: null }).activeId).toBeNull();
  });

  it("imports cURL text and asks before reading or writing files", async () => {
    const { invoke, dialogs } = await setup();
    await expect(invoke(IPC.importText, { text: "curl https://x.test" })).resolves.toMatchObject({
      kind: "request",
    });
    await expect(invoke(IPC.importFile)).resolves.toBeNull();
    expect(dialogs.openText).toHaveBeenCalledTimes(1);
    await expect(
      invoke(IPC.httpCachedSchema, { url: "https://x.test/graphql" }),
    ).resolves.toBeNull();
  });
});
