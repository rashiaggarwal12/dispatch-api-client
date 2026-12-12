import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { startEchoServer } from "@dispatch/echo-server";
import { launchApp } from "./helpers";

/**
 * Runs against an installed build: set DISPATCH_APP_EXE to its executable, e.g.
 * %LOCALAPPDATA%\Programs\dispatch\Dispatch.exe after running the installer from `pnpm package`.
 */
test.skip(!process.env["DISPATCH_APP_EXE"], "needs DISPATCH_APP_EXE (an installed build)");

test("the installed app starts, sends a request and keeps it in history", async () => {
  const echo = await startEchoServer();
  const { app, page } = await launchApp();
  try {
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    await expect(page.getByRole("contentinfo")).toContainText(/v\d+\.\d+\.\d+/);
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo?from=installer`);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    await expect(page.getByTestId("json-viewer").locator(".tree")).toContainText('"installer"');
    await page
      .getByRole("tablist", { name: "Sidebar sections" })
      .getByRole("tab", { name: "History" })
      .click();
    await expect(page.getByRole("navigation", { name: "Sidebar" })).toContainText("/echo");
    await page.screenshot({ path: "test-results/installed-app.png" });
  } finally {
    await app.close();
    await echo.close();
  }
});

test("a dispatch:// link opened by the OS reaches the running app", async () => {
  test.skip(process.platform !== "win32", "opens the link with the Windows shell");
  // The OS starts a second instance with the link, which hands it to this one. Both use the
  // default user data folder, as they would for a real user.
  const { app, page } = await launchApp(null);
  try {
    await expect(page.getByLabel("Request URL")).toBeVisible();
    const token = "x".repeat(43);
    execFileSync("cmd.exe", ["/c", "start", "", `dispatch://invite/${token}`]);
    const dialog = page.getByRole("dialog", { name: "Sign in to Dispatch" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toContainText("Sign in to join the workspace you were invited to.");
  } finally {
    await app.close();
  }
});
