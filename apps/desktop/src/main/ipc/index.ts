import { z } from "zod";
import {
  CancelRequestInputSchema,
  newId,
  SendRequestInputSchema,
  type Item,
} from "@dispatch/shared";
import { SIGNED_OUT_STATE, type SyncStatus } from "../../common/cloud";
import { IPC } from "../../common/ipc";
import { SettingsUpdateSchema, type AppSettings } from "../../common/settings";
import {
  CachedSchemaInputSchema,
  CreateCollectionInputSchema,
  CreateEnvironmentInputSchema,
  CreateItemInputSchema,
  ExportInputSchema,
  ExportRunReportInputSchema,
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
  AcceptInviteInputSchema,
  CreateWorkspaceInputSchema,
  InviteInputSchema,
  MemberInputSchema,
  MoveCollectionInputSchema,
  RenameWorkspaceInputSchema,
  SendCodeInputSchema,
  SetActiveWorkspaceInputSchema,
  SetRoleInputSchema,
  SignInInputSchema,
  SignUpInputSchema,
  VerifyCodeInputSchema,
  type EnvironmentsState,
  type PickedFile,
  type Session,
} from "../../common/schemas";
import type { CloudService } from "../cloud/service";
import type { HttpEngine } from "../http/engine";
import { cachedSchema, fetchSchema } from "../http/graphql-schema";
import { sendRequest } from "../http/send";
import { exportCollection, importFile, importText } from "../import-export";
import { loadSettings, SETTINGS_KEY } from "../settings";
import type { LocalStore } from "../store";
import type { ValidatedRegistrar } from "./validated";
import {
  WsCloseInputSchema,
  WsConnectInputSchema,
  WsSendInputSchema,
} from "../../common/websocket";
import type { WsManager } from "../ws/manager";

export const SESSION_KEY = "session";

/** Native dialogs, behind an interface so handlers can be tested without Electron. */
export type Dialogs = {
  pickFile: () => Promise<PickedFile | null>;
  saveFile: (suggestedName: string, data: Buffer) => Promise<boolean>;
  /** Ask for a JSON file to import and read it. */
  openText: () => Promise<{ name: string; text: string } | null>;
  saveText: (suggestedName: string, text: string, kind?: "json" | "csv") => Promise<boolean>;
};

export type IpcDeps = {
  engine: HttpEngine;
  store: LocalStore;
  dialogs: Dialogs;
  appInfo: { version: string; platform: string };
  /** A downloaded update, in installed builds. */
  updates?: { pending: () => string | null; install: () => void };
  logger?: { warn: (...args: unknown[]) => void };
  /** Told about secret values about to be used, so the log can mask them. */
  onSecrets?: (values: string[]) => void;
  /** Accounts, workspaces and sync. Without it the app is local-only. */
  cloud?: CloudService;
  /** Settings changed: apply what main owns (theme, zoom). */
  onSettingsChanged?: (settings: AppSettings) => void;
  /** WebSocket connections. Without it the app has no WebSocket support. */
  ws?: WsManager;
  /** The page asked for the workspace state, which it does once it listens for events. */
  onRendererReady?: () => void;
};

const EMPTY_SESSION: Session = { tabs: [], activeTabId: null };

export function registerIpcHandlers(handle: ValidatedRegistrar, deps: IpcDeps): void {
  const { engine, store, dialogs, cloud } = deps;

  /** The workspace being shown (null = Personal). */
  const scope = (): string | null => cloud?.activeId() ?? null;
  /** Edits in a workspace need the editor role; Personal data is always editable. */
  const guard = (workspaceId: string | null): void => {
    if (workspaceId === null) return;
    if (!cloud) throw new Error("Sign in to edit workspace data.");
    cloud.assertCanEdit(workspaceId);
  };
  /** Run an edit in `workspaceId`, then let sync know. */
  const edit = <T>(workspaceId: string | null, fn: () => T): T => {
    guard(workspaceId);
    const result = fn();
    if (workspaceId !== null) cloud?.engine.notifyLocalChange(workspaceId);
    return result;
  };
  const itemWs = (id: string): string | null => store.items.get(id)?.workspaceId ?? null;
  const envWs = (id: string): string | null => store.environments.get(id)?.workspaceId ?? null;
  const needCloud = (): CloudService => {
    if (!cloud) throw new Error("Sync isn't set up in this build.");
    return cloud;
  };

  handle(IPC.appInfo, z.undefined(), () => deps.appInfo);
  handle(IPC.appPendingUpdate, z.undefined(), () => deps.updates?.pending() ?? null);
  handle(IPC.appInstallUpdate, z.undefined(), () => {
    if (!deps.updates?.pending()) throw new Error("No update is ready to install.");
    deps.updates.install();
  });

  handle(IPC.httpSend, SendRequestInputSchema, (input) =>
    sendRequest(
      { ...deps, captureEdit: { guard, notify: (ws) => cloud?.engine.notifyLocalChange(ws) } },
      input,
    ),
  );
  handle(IPC.httpCancel, CancelRequestInputSchema, (input) => engine.cancel(input.executionId));
  handle(IPC.httpFetchSchema, FetchSchemaInputSchema, (input) => fetchSchema(deps, input));
  handle(IPC.httpCachedSchema, CachedSchemaInputSchema, (input) => cachedSchema(store, input.url));

  handle(IPC.itemsList, z.undefined(), () => store.items.list());
  handle(IPC.itemsGet, IdInputSchema, (input) => store.items.get(input.id) ?? null);
  handle(IPC.itemsSave, SaveItemInputSchema, (item) => {
    const target = item.parentId ? itemWs(item.parentId) : item.workspaceId;
    const existing = store.items.get(item.id);
    if (existing && existing.workspaceId !== target) {
      throw new Error("Items can't be moved between workspaces this way. Use Move to workspace.");
    }
    return edit(target, () => store.items.save({ ...item, workspaceId: target }));
  });
  handle(IPC.itemsCreateCollection, CreateCollectionInputSchema, (input) => {
    const ws = scope();
    return edit(ws, () => store.items.createCollection(input.name, ws));
  });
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
    return edit(item.workspaceId, () => store.items.save(item));
  });
  handle(IPC.itemsMove, MoveItemInputSchema, (input) =>
    edit(itemWs(input.id), () => store.items.move(input)),
  );
  handle(IPC.itemsDelete, IdInputSchema, (input) =>
    edit(itemWs(input.id), () => store.items.delete(input.id)),
  );
  handle(IPC.itemsDuplicate, IdInputSchema, (input) =>
    edit(itemWs(input.id), () => store.items.duplicate(input.id)),
  );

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
  handle(IPC.environmentsCreate, CreateEnvironmentInputSchema, (input) => {
    const ws = scope();
    return edit(ws, () => store.environments.create(input.name, ws));
  });
  handle(IPC.environmentsSave, SaveEnvironmentInputSchema, (env) => {
    const existing = store.environments.get(env.id);
    const ws = existing ? existing.workspaceId : env.workspaceId;
    if (existing && existing.workspaceId !== env.workspaceId) {
      throw new Error("An environment can't be moved to another workspace.");
    }
    return edit(ws, () => store.environments.save(env));
  });
  handle(IPC.environmentsDelete, IdInputSchema, (input) =>
    edit(envWs(input.id), () => store.environments.delete(input.id)),
  );
  handle(IPC.environmentsSetActive, SetActiveEnvironmentInputSchema, (input) =>
    store.environments.setActiveId(input.id),
  );

  handle(IPC.importFile, z.undefined(), async () => {
    const ws = scope();
    guard(ws);
    const outcome = await importFile(store, dialogs, ws);
    if (outcome?.kind === "collection" && ws) cloud?.engine.notifyLocalChange(ws);
    return outcome;
  });
  handle(IPC.importText, ImportTextInputSchema, (input) => {
    const ws = scope();
    guard(ws);
    const outcome = importText(store, input.text, ws);
    if (outcome.kind === "collection" && ws) cloud?.engine.notifyLocalChange(ws);
    return outcome;
  });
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
  handle(IPC.settingsGet, z.undefined(), () => loadSettings(store));
  handle(IPC.settingsUpdate, SettingsUpdateSchema, (update) => {
    const before = loadSettings(store);
    const next = { ...before, ...update };
    store.kv.set(SETTINGS_KEY, next);
    if (next.historyLimit < before.historyLimit) store.history.trim(next.historyLimit);
    deps.onSettingsChanged?.(next);
    return next;
  });

  handle(IPC.authSignIn, SignInInputSchema, (i) => needCloud().signIn(i.email, i.password));
  handle(IPC.authSignUp, SignUpInputSchema, (i) => needCloud().signUp(i.email, i.password));
  handle(IPC.authSendCode, SendCodeInputSchema, (i) => needCloud().sendCode(i.email));
  handle(IPC.authVerifyCode, VerifyCodeInputSchema, (i) => needCloud().verifyCode(i.email, i.code));
  handle(IPC.authSignOut, z.undefined(), () => needCloud().signOut());

  handle(IPC.workspacesState, z.undefined(), () => {
    deps.onRendererReady?.();
    return cloud ? cloud.state() : SIGNED_OUT_STATE;
  });
  handle(IPC.workspacesRefresh, z.undefined(), () => needCloud().refresh());
  handle(IPC.workspacesSetActive, SetActiveWorkspaceInputSchema, (i) =>
    needCloud().setActive(i.id),
  );
  handle(IPC.workspacesCreate, CreateWorkspaceInputSchema, (i) =>
    needCloud().createWorkspace(i.name),
  );
  handle(IPC.workspacesRename, RenameWorkspaceInputSchema, (i) =>
    needCloud().renameWorkspace(i.id, i.name),
  );
  handle(IPC.workspacesDelete, IdInputSchema, (i) => needCloud().deleteWorkspace(i.id));
  handle(IPC.workspacesInvite, InviteInputSchema, (i) =>
    needCloud().createInvite(i.workspaceId, i.email, i.role),
  );
  handle(IPC.workspacesAcceptInvite, AcceptInviteInputSchema, (i) =>
    needCloud().acceptInvite(i.link),
  );
  handle(IPC.workspacesSetRole, SetRoleInputSchema, (i) =>
    needCloud().setMemberRole(i.workspaceId, i.userId, i.role),
  );
  handle(IPC.workspacesRemoveMember, MemberInputSchema, (i) =>
    needCloud().removeMember(i.workspaceId, i.userId),
  );
  handle(IPC.workspacesOverview, IdInputSchema, (i) => needCloud().overview(i.id));
  handle(IPC.workspacesMoveCollection, MoveCollectionInputSchema, (i) =>
    needCloud().moveCollection(i.collectionId, i.workspaceId),
  );
  handle(IPC.syncStatus, z.undefined(), () =>
    cloud
      ? cloud.engine.getStatus()
      : ({
          state: "signed-out",
          lastSyncedAt: null,
          pending: 0,
          message: null,
        } satisfies SyncStatus),
  );
  handle(IPC.syncNow, z.undefined(), () => needCloud().engine.syncNow());

  const needWs = (): WsManager => {
    if (!deps.ws) throw new Error("WebSockets aren't available.");
    return deps.ws;
  };
  handle(IPC.wsConnect, WsConnectInputSchema, (input) => needWs().connect(input));
  handle(IPC.wsSend, WsSendInputSchema, (input) => needWs().send(input));
  handle(IPC.wsClose, WsCloseInputSchema, (input) => needWs().close(input));

  handle(IPC.dialogPickFile, z.undefined(), () => dialogs.pickFile());
  handle(IPC.runnerExportReport, ExportRunReportInputSchema, (input) =>
    dialogs.saveText(input.suggestedName, input.text, input.format),
  );
  handle(IPC.dialogSaveBody, SaveBodyInputSchema, (input) =>
    dialogs.saveFile(input.suggestedName, Buffer.from(input.bodyBase64, "base64")),
  );
}
