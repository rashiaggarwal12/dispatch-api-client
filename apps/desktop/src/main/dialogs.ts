import { dialog, type BrowserWindow } from "electron";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import type { Dialogs } from "./ipc";

/** Largest collection file we read for import. */
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const JSON_FILTERS = [
  { name: "JSON", extensions: ["json"] },
  { name: "All files", extensions: ["*"] },
];
const CSV_FILTERS = [
  { name: "CSV", extensions: ["csv"] },
  { name: "All files", extensions: ["*"] },
];

/** File access only ever happens through native dialogs the user answers. */
export function createDialogs(getWindow: () => BrowserWindow | null): Dialogs {
  const open = (opts: Electron.OpenDialogOptions) => {
    const win = getWindow();
    return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
  };
  const save = (opts: Electron.SaveDialogOptions) => {
    const win = getWindow();
    return win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts);
  };
  return {
    async pickFile() {
      const res = await open({ properties: ["openFile"] });
      const path = res.canceled ? undefined : res.filePaths[0];
      if (!path) return null;
      const info = await stat(path);
      return { path, name: basename(path), sizeBytes: info.size };
    },
    async saveFile(suggestedName, data) {
      const res = await save({ defaultPath: basename(suggestedName) || "response" });
      if (res.canceled || !res.filePath) return false;
      await writeFile(res.filePath, data);
      return true;
    },
    async openText() {
      const res = await open({ properties: ["openFile"], filters: JSON_FILTERS });
      const path = res.canceled ? undefined : res.filePaths[0];
      if (!path) return null;
      const info = await stat(path);
      if (info.size > MAX_IMPORT_BYTES) {
        throw new Error("That file is larger than 50 MB.");
      }
      return { name: basename(path), text: await readFile(path, "utf8") };
    },
    async saveText(suggestedName, text, kind = "json") {
      const filters = kind === "csv" ? CSV_FILTERS : JSON_FILTERS;
      const res = await save({ defaultPath: basename(suggestedName), filters });
      if (res.canceled || !res.filePath) return false;
      await writeFile(res.filePath, text, "utf8");
      return true;
    },
  };
}
