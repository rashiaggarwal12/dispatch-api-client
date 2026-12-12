import { z } from "zod";
import {
  CancelRequestInputSchema,
  newId,
  SendRequestInputSchema,
  type Item,
} from "@dispatch/shared";
import { IPC } from "../../common/ipc";
import {
  CachedSchemaInputSchema,
  CreateCollectionInputSchema,
  CreateEnvironmentInputSchema,
  CreateItemInputSchema,
  ExportInputSchema,
  FetchSchemaInputSchema,
  HistoryListInputSchema,
  IdInputSchema,
  ImportTextInputSchema,
  MoveItemInputSchema,
  SaveBodyInputSchema,
  SaveEnvironmentInputSchema,
  SaveItemInputSchema,
  SessionSchema,
  SetActiveEnvironmentInputSchema,
  type EnvironmentsState,
  type PickedFile,
  type Session,
} from "../../common/schemas";
import type { HttpEngine } from "../http/engine";
import { cachedSchema, fetchSchema } from "../http/graphql-schema";
import { sendRequest } from "../http/send";
import { exportCollection, importFile, importText } from "../import-export";
import type { LocalStore } from "../store";
import type { ValidatedRegistrar } from "./validated";

export const SESSION_KEY = "session";

/** Native dialogs, behind an interface so handlers can be tested without Electron. */
export type Dialogs = {
  pickFile: () => Promise<PickedFile | null>;
  saveFile: (suggestedName: string, data: Buffer) => Promise<boolean>;
  /** Ask for a JSON file to import and read it. */
  openText: () => Promise<{ name: string; text: string } | null>;
  saveText: (suggestedName: string, text: string) => Promise<boolean>;
};

export type IpcDeps = {
  engine: HttpEngine;
  store: LocalStore;
  dialogs: Dialogs;
  appInfo: { version: string; platform: string };
  logger?: { warn: (...args: unknown[]) => void };
  /** Told about secret values about to be used, so the log can mask them. */
  onSecrets?: (values: string[]) => void;
};

const EMPTY_SESSION: Session = { tabs: [], activeTabId: null };

export function registerIpcHandlers(handle: ValidatedRegistrar, deps: IpcDeps): void {
  const { engine, store, dialogs } = deps;

  handle(IPC.appInfo, z.undefined(), () => deps.appInfo);

  handle(IPC.httpSend, SendRequestInputSchema, (input) => sendRequest(deps, input));
  handle(IPC.httpCancel, CancelRequestInputSchema, (input) => engine.cancel(input.executionId));
  handle(IPC.httpFetchSchema, FetchSchemaInputSchema, (input) => fetchSchema(deps, input));
  handle(IPC.httpCachedSchema, CachedSchemaInputSchema, (input) => cachedSchema(store, input.url));

  handle(IPC.itemsList, z.undefined(), () => store.items.list());
  handle(IPC.itemsGet, IdInputSchema, (input) => store.items.get(input.id) ?? null);
  handle(IPC.itemsSave, SaveItemInputSchema, (item) => store.items.save(item));
  handle(IPC.itemsCreateCollection, CreateCollectionInputSchema, (input) =>
    store.items.createCollection(input.name),
  );
  handle(IPC.itemsCreate, CreateItemInputSchema, (input) => {
    const item: Item = {
      id: newId(),
      workspaceId: store.items.get(input.parentId)?.workspaceId ?? null,
      parentId: input.parentId,
      kind: input.kind,
      name: input.name,
      sortOrder: store.items.nextSortOrder(input.parentId),
      ...(input.kind === "request" && input.request ? { request: input.request } : {}),
      ...(input.kind === "folder" ? { auth: { type: "inherit" } } : {}),
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    };
    if (input.kind === "request" && !input.request) {
      throw new Error("A new request needs its request details.");
    }
    return store.items.save(item);
  });
  handle(IPC.itemsMove, MoveItemInputSchema, (input) => store.items.move(input));
  handle(IPC.itemsDelete, IdInputSchema, (input) => store.items.delete(input.id));
  handle(IPC.itemsDuplicate, IdInputSchema, (input) => store.items.duplicate(input.id));

  const envState = (): EnvironmentsState => {
    const globals = store.environments.globals();
    return {
      environments: store.environments.list(),
      globalsId: globals.id,
      activeId: store.environments.getActiveId(),
      secretsPersistent: store.secrets.persistent,
    };
  };
  handle(IPC.environmentsState, z.undefined(), envState);
  handle(IPC.environmentsCreate, CreateEnvironmentInputSchema, (input) =>
    store.environments.create(input.name),
  );
  handle(IPC.environmentsSave, SaveEnvironmentInputSchema, (env) => store.environments.save(env));
  handle(IPC.environmentsDelete, IdInputSchema, (input) => store.environments.delete(input.id));
  handle(IPC.environmentsSetActive, SetActiveEnvironmentInputSchema, (input) =>
    store.environments.setActiveId(input.id),
  );

  handle(IPC.importFile, z.undefined(), () => importFile(store, dialogs));
  handle(IPC.importText, ImportTextInputSchema, (input) => importText(store, input.text));
  handle(IPC.exportCollection, ExportInputSchema, (input) =>
    exportCollection(store, dialogs, input),
  );

  handle(IPC.historyList, HistoryListInputSchema, (input) => store.history.list(input));
  handle(IPC.historyGet, IdInputSchema, (input) => store.history.get(input.id) ?? null);
  handle(IPC.historyClear, z.undefined(), () => store.history.clear());

  handle(IPC.settingsGetSession, z.undefined(), () => {
    const parsed = SessionSchema.safeParse(store.kv.get(SESSION_KEY));
    return parsed.success ? parsed.data : EMPTY_SESSION;
  });
  handle(IPC.settingsSaveSession, SessionSchema, (session) => store.kv.set(SESSION_KEY, session));

  handle(IPC.dialogPickFile, z.undefined(), () => dialogs.pickFile());
  handle(IPC.dialogSaveBody, SaveBodyInputSchema, (input) =>
    dialogs.saveFile(input.suggestedName, Buffer.from(input.bodyBase64, "base64")),
  );
}
