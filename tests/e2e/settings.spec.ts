import { expect, test } from "@playwright/test";
import { launchApp, newUserDataDir } from "./helpers";

test("settings change the theme, font size and new-request defaults, and survive a restart", async () => {
  const dir = newUserDataDir();
  let { app, page } = await launchApp(dir);
  try {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("radio", { name: "Light" }).check();
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe("rgb(246, 247, 249)");
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("light");

    await dialog.getByLabel("Font size").selectOption("16");
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
        ),
      )
      .toBeCloseTo(16 / 14);

    await dialog.getByLabel("Timeout in seconds (0 for none)").fill("5");
    await dialog.getByLabel("Timeout in seconds (0 for none)").press("Enter");
    await dialog.getByRole("checkbox", { name: "Verify TLS certificates" }).uncheck();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);

    // A new tab uses the new defaults.
    await page.keyboard.press("Control+t");
    await page
      .getByRole("tablist", { name: "Request sections" })
      .getByRole("tab", { name: "Settings" })
      .click();
    await expect(page.getByLabel("Timeout (ms, 0 = none)")).toHaveValue("5000");
    await expect(page.getByRole("checkbox", { name: "Verify TLS certificates" })).not.toBeChecked();

    // Ctrl+, opens Settings from the keyboard.
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    await app.close();
  }

  ({ app, page } = await launchApp(dir));
  try {
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe("rgb(246, 247, 249)");
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
        ),
      )
      .toBeCloseTo(16 / 14);
  } finally {
    await app.close();
  }
});
