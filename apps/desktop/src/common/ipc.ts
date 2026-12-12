/** IPC channel names shared by main and preload. The renderer never sees these. */
export const IPC = {
  httpSend: "http:send",
  httpCancel: "http:cancel",
  appInfo: "app:info",
  itemsList: "items:list",
  itemsGet: "items:get",
  itemsSave: "items:save",
  itemsCreateCollection: "items:create-collection",
  historyList: "history:list",
  historyGet: "history:get",
  historyClear: "history:clear",
  settingsGetSession: "settings:get-session",
  settingsSaveSession: "settings:save-session",
  dialogPickFile: "dialog:pick-file",
  dialogSaveBody: "dialog:save-body",
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];

/** Events main may push to the renderer. `window.api.on` only accepts these names. */
export const EVENT_NAMES = ["sync:status", "auth:changed", "remote:updated"] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export function isEventName(name: unknown): name is EventName {
  return typeof name === "string" && (EVENT_NAMES as readonly string[]).includes(name);
}
