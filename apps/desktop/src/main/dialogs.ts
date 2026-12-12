import { dialog, type BrowserWindow } from "electron";
import { stat, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import type { Dialogs } from "./ipc";

/** File access only ever happens through native dialogs the user answers. */
export function createDialogs(getWindow: () => BrowserWindow | null): Dialogs {
  return {
    async pickFile() {
      const win = getWindow();
      const opts = { properties: ["openFile" as const] };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      const path = res.canceled ? undefined : res.filePaths[0];
      if (!path) return null;
      const info = await stat(path);
      return { path, name: basename(path), sizeBytes: info.size };
    },
    async saveFile(suggestedName, data) {
      const win = getWindow();
      const opts = { defaultPath: basename(suggestedName) || "response" };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return false;
      await writeFile(res.filePath, data);
      return true;
    },
  };
}
