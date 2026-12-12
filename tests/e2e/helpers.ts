import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = fileURLToPath(new URL("../../apps/desktop", import.meta.url));
const requireFromDesktop = createRequire(join(desktopDir, "package.json"));

export function newUserDataDir(): string {
  return mkdtempSync(join(tmpdir(), "dispatch-e2e-"));
}

export async function launchApp(
  userDataDir = newUserDataDir(),
  opts: { args?: string[]; env?: Record<string, string> } = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const executablePath = requireFromDesktop("electron") as unknown as string;
  const env = { ...process.env, ...opts.env } as Record<string, string>;
  delete env["ELECTRON_RENDERER_URL"];
  const app = await electron.launch({
    executablePath,
    args: [desktopDir, `--user-data-dir=${userDataDir}`, ...(opts.args ?? [])],
    env,
    // Let the app's own theme setting decide prefers-color-scheme instead of Playwright.
    colorScheme: null,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  return { app, page };
}
