/** IPC channel names shared by main and preload. The renderer never sees these. */
export const IPC = {
  httpSend: "http:send",
  httpCancel: "http:cancel",
  httpFetchSchema: "http:fetch-schema",
  httpCachedSchema: "http:cached-schema",
  appInfo: "app:info",
  appPendingUpdate: "app:pending-update",
  appInstallUpdate: "app:install-update",
  itemsList: "items:list",
  itemsGet: "items:get",
  itemsSave: "items:save",
  itemsCreateCollection: "items:create-collection",
  itemsCreate: "items:create",
  itemsMove: "items:move",
  itemsDelete: "items:delete",
  itemsDuplicate: "items:duplicate",
  environmentsState: "environments:state",
  environmentsCreate: "environments:create",
  environmentsSave: "environments:save",
  environmentsDelete: "environments:delete",
  environmentsSetActive: "environments:set-active",
  importFile: "import-export:import-file",
  importText: "import-export:import-text",
  exportCollection: "import-export:export-collection",
  historyList: "history:list",
  historyGet: "history:get",
  historyClear: "history:clear",
  settingsGetSession: "settings:get-session",
  settingsSaveSession: "settings:save-session",
  settingsGet: "settings:get",
  settingsUpdate: "settings:update",
  authSignIn: "auth:sign-in",
  authSignUp: "auth:sign-up",
  authSendCode: "auth:send-code",
  authVerifyCode: "auth:verify-code",
  authSignOut: "auth:sign-out",
  workspacesState: "workspaces:state",
  workspacesRefresh: "workspaces:refresh",
  workspacesSetActive: "workspaces:set-active",
  workspacesCreate: "workspaces:create",
  workspacesRename: "workspaces:rename",
  workspacesDelete: "workspaces:delete",
  workspacesInvite: "workspaces:invite",
  workspacesAcceptInvite: "workspaces:accept-invite",
  workspacesSetRole: "workspaces:set-role",
  workspacesRemoveMember: "workspaces:remove-member",
  workspacesOverview: "workspaces:overview",
  workspacesMoveCollection: "workspaces:move-collection",
  syncStatus: "sync:get-status",
  syncNow: "sync:now",
  dialogPickFile: "dialog:pick-file",
  dialogSaveBody: "dialog:save-body",
  runnerExportReport: "runner:export-report",
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];

/** Events main may push to the renderer. `window.api.on` only accepts these names. */
export const EVENT_NAMES = [
  "sync:status",
  "sync:conflicts",
  "auth:changed",
  "workspaces:changed",
  "remote:updated",
  "invite:result",
  "update:ready",
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export function isEventName(name: unknown): name is EventName {
  return typeof name === "string" && (EVENT_NAMES as readonly string[]).includes(name);
}
