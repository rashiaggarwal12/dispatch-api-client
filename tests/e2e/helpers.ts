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

/** `userDataDir: null` uses the app's default folder, as an app opened by the OS would. */
export async function launchApp(
  userDataDir: string | null = newUserDataDir(),
  opts: { args?: string[]; env?: Record<string, string> } = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  // DISPATCH_APP_EXE runs an installed build instead of the dev build in apps/desktop/out.
  const installed = process.env["DISPATCH_APP_EXE"];
  const executablePath = installed ?? (requireFromDesktop("electron") as unknown as string);
  const env = { ...process.env, ...opts.env } as Record<string, string>;
  delete env["ELECTRON_RENDERER_URL"];
  const app = await electron.launch({
    executablePath,
    args: [
      ...(installed ? [] : [desktopDir]),
      ...(userDataDir === null ? [] : [`--user-data-dir=${userDataDir}`]),
      ...(opts.args ?? []),
    ],
    env,
    // Let the app's own theme setting decide prefers-color-scheme instead of Playwright.
    colorScheme: null,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  return { app, page };
}
