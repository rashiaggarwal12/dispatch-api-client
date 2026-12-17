import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC, isEventName } from "../common/ipc";
import type { DispatchApi } from "./api-types";

const api: DispatchApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    pendingUpdate: () => ipcRenderer.invoke(IPC.appPendingUpdate),
    installUpdate: () => ipcRenderer.invoke(IPC.appInstallUpdate),
  },
  http: {
    send: (input) => ipcRenderer.invoke(IPC.httpSend, input),
    cancel: (executionId) => ipcRenderer.invoke(IPC.httpCancel, { executionId }),
    fetchSchema: (input) => ipcRenderer.invoke(IPC.httpFetchSchema, input),
    cachedSchema: (url) => ipcRenderer.invoke(IPC.httpCachedSchema, { url }),
  },
  items: {
    list: () => ipcRenderer.invoke(IPC.itemsList),
    get: (id) => ipcRenderer.invoke(IPC.itemsGet, { id }),
    save: (item) => ipcRenderer.invoke(IPC.itemsSave, item),
    createCollection: (name) => ipcRenderer.invoke(IPC.itemsCreateCollection, { name }),
    create: (input) => ipcRenderer.invoke(IPC.itemsCreate, input),
    move: (input) => ipcRenderer.invoke(IPC.itemsMove, input),
    delete: (id) => ipcRenderer.invoke(IPC.itemsDelete, { id }),
    duplicate: (id) => ipcRenderer.invoke(IPC.itemsDuplicate, { id }),
  },
  environments: {
    state: () => ipcRenderer.invoke(IPC.environmentsState),
    create: (name) => ipcRenderer.invoke(IPC.environmentsCreate, { name }),
    save: (env) => ipcRenderer.invoke(IPC.environmentsSave, env),
    delete: (id) => ipcRenderer.invoke(IPC.environmentsDelete, { id }),
    setActive: (id) => ipcRenderer.invoke(IPC.environmentsSetActive, { id }),
  },
  importExport: {
    importFile: () => ipcRenderer.invoke(IPC.importFile),
    importText: (text) => ipcRenderer.invoke(IPC.importText, { text }),
    exportCollection: (input) => ipcRenderer.invoke(IPC.exportCollection, input),
  },
  history: {
    list: (input) => ipcRenderer.invoke(IPC.historyList, input),
    get: (id) => ipcRenderer.invoke(IPC.historyGet, { id }),
    clear: () => ipcRenderer.invoke(IPC.historyClear),
  },
  settings: {
    getSession: () => ipcRenderer.invoke(IPC.settingsGetSession),
    saveSession: (session) => ipcRenderer.invoke(IPC.settingsSaveSession, session),
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (update) => ipcRenderer.invoke(IPC.settingsUpdate, update),
  },
  auth: {
    signIn: (email, password) => ipcRenderer.invoke(IPC.authSignIn, { email, password }),
    signUp: (email, password) => ipcRenderer.invoke(IPC.authSignUp, { email, password }),
    sendCode: (email) => ipcRenderer.invoke(IPC.authSendCode, { email }),
    verifyCode: (email, code) => ipcRenderer.invoke(IPC.authVerifyCode, { email, code }),
    signOut: () => ipcRenderer.invoke(IPC.authSignOut),
  },
  workspaces: {
    state: () => ipcRenderer.invoke(IPC.workspacesState),
    refresh: () => ipcRenderer.invoke(IPC.workspacesRefresh),
    setActive: (id) => ipcRenderer.invoke(IPC.workspacesSetActive, { id }),
    create: (name) => ipcRenderer.invoke(IPC.workspacesCreate, { name }),
    rename: (id, name) => ipcRenderer.invoke(IPC.workspacesRename, { id, name }),
    delete: (id) => ipcRenderer.invoke(IPC.workspacesDelete, { id }),
    invite: (input) => ipcRenderer.invoke(IPC.workspacesInvite, input),
    acceptInvite: (link) => ipcRenderer.invoke(IPC.workspacesAcceptInvite, { link }),
    setRole: (input) => ipcRenderer.invoke(IPC.workspacesSetRole, input),
    removeMember: (input) => ipcRenderer.invoke(IPC.workspacesRemoveMember, input),
    overview: (id) => ipcRenderer.invoke(IPC.workspacesOverview, { id }),
    moveCollection: (input) => ipcRenderer.invoke(IPC.workspacesMoveCollection, input),
  },
  sync: {
    status: () => ipcRenderer.invoke(IPC.syncStatus),
    now: () => ipcRenderer.invoke(IPC.syncNow),
  },
  dialog: {
    pickFile: () => ipcRenderer.invoke(IPC.dialogPickFile),
    saveBody: (suggestedName, bodyBase64) =>
      ipcRenderer.invoke(IPC.dialogSaveBody, { suggestedName, bodyBase64 }),
  },
  runner: {
    exportReport: (input) => ipcRenderer.invoke(IPC.runnerExportReport, input),
  },
  ws: {
    connect: (input) => ipcRenderer.invoke(IPC.wsConnect, input),
    send: (input) => ipcRenderer.invoke(IPC.wsSend, input),
    close: (input) => ipcRenderer.invoke(IPC.wsClose, input),
  },
  on: (event, cb) => {
    if (!isEventName(event)) throw new Error(`Unknown event: ${String(event)}`);
    // Never hand the IpcRendererEvent (which carries `sender`) to the renderer.
    const listener = (_e: IpcRendererEvent, payload: unknown): void => cb(payload);
    ipcRenderer.on(event, listener);
    return () => {
      ipcRenderer.removeListener(event, listener);
    };
  },
};

contextBridge.exposeInMainWorld("api", api);
