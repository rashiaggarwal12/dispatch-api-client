import { expect, test } from "@playwright/test";
import { launchApp } from "./helpers";

test("renderer has no Node.js access and only the typed bridge", async () => {
  const { app, page } = await launchApp();
  try {
    const globals = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return {
        require: typeof w["require"],
        process: typeof w["process"],
        module: typeof w["module"],
        Buffer: typeof w["Buffer"],
        api: typeof w["api"],
        ipcRenderer: typeof (w["api"] as Record<string, unknown> | undefined)?.["ipcRenderer"],
        apiKeys: Object.keys((w["api"] as object | undefined) ?? {}).sort(),
      };
    });
    expect(globals.require).toBe("undefined");
    expect(globals.process).toBe("undefined");
    expect(globals.module).toBe("undefined");
    expect(globals.Buffer).toBe("undefined");
    expect(globals.api).toBe("object");
    expect(globals.ipcRenderer).toBe("undefined");
    expect(globals.apiKeys).toEqual([
      "app",
      "auth",
      "dialog",
      "environments",
      "history",
      "http",
      "importExport",
      "items",
      "on",
      "runner",
      "settings",
      "sync",
      "workspaces",
      "ws",
    ]);

    const prefs = await app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0]!.webContents;
      // getLastWebPreferences is available on WebContents at runtime.
      const p = (
        wc as unknown as { getLastWebPreferences: () => Record<string, unknown> }
      ).getLastWebPreferences();
      return {
        contextIsolation: p["contextIsolation"],
        sandbox: p["sandbox"],
        nodeIntegration: p["nodeIntegration"],
        webSecurity: p["webSecurity"],
      };
    });
    expect(prefs).toEqual({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    });

    // window.open is denied: no second window appears and the system browser
    // is never asked to open the URL.
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __openedExternally: string[] };
      g.__openedExternally = [];
      shell.openExternal = (url: string) => {
        g.__openedExternally.push(url);
        return Promise.resolve();
      };
    });
    await page.evaluate(() => window.open("https://example.invalid/"));
    await page.waitForTimeout(300);
    expect(app.windows()).toHaveLength(1);
    const opened = await app.evaluate(
      () => (globalThis as unknown as { __openedExternally: string[] }).__openedExternally,
    );
    expect(opened).toEqual([]);
  } finally {
    await app.close();
  }
});
