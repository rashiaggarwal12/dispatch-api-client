import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC, isEventName } from "../common/ipc";
import type { DispatchApi } from "./api-types";

const api: DispatchApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
  },
  http: {
    send: (input) => ipcRenderer.invoke(IPC.httpSend, input),
    cancel: (executionId) => ipcRenderer.invoke(IPC.httpCancel, { executionId }),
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
