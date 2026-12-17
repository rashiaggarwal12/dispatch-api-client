import axe from "axe-core";
import { expect, test, type Page } from "@playwright/test";
import { startEchoServer } from "@dispatch/echo-server";
import { newRequestDef } from "@dispatch/shared";
import type { DispatchApi } from "../../apps/desktop/src/preload/api-types";
import { launchApp } from "./helpers";

type AppWindow = Window & { api: DispatchApi };

/** axe-core's WCAG 2.1 A and AA rules on what's on screen now. */
async function expectNoViolations(page: Page, screen: string): Promise<void> {
  // Injected through the debugger protocol, so the page's CSP doesn't apply.
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const run = (window as unknown as { axe: typeof axe }).axe.run;
    const results = await run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return results.violations.map(
      (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
    );
  });
  expect(violations, screen).toEqual([]);
}

for (const theme of ["dark", "light"] as const) {
  test(`main screens pass axe WCAG AA checks in the ${theme} theme`, async () => {
    const echo = await startEchoServer();
    const { app, page } = await launchApp();
    try {
      await page.evaluate(
        (t) => (window as unknown as AppWindow).api.settings.update({ theme: t }),
        theme,
      );
      await expect(page.getByLabel("Request URL")).toBeVisible();
      const background = theme === "dark" ? "rgb(22, 24, 29)" : "rgb(246, 247, 249)";
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
        .toBe(background);
      await expectNoViolations(page, "empty app");

      await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo?hello=world`);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByTestId("response-status")).toHaveText("200 OK");
      await expectNoViolations(page, "JSON response");

      for (const tab of ["Headers", "Timing", "Diff", "Request"]) {
        await page
          .getByRole("tablist", { name: "Response views" })
          .getByRole("tab", { name: tab })
          .click();
        await expectNoViolations(page, `response ${tab}`);
      }
      for (const tab of ["Body", "Auth", "Capture", "Settings"]) {
        await page
          .getByRole("tablist", { name: "Request sections" })
          .getByRole("tab", { name: tab })
          .click();
        await expectNoViolations(page, `request ${tab}`);
      }

      const sidebar = page.getByRole("tablist", { name: "Sidebar sections" });
      await sidebar.getByRole("tab", { name: "Envs" }).click();
      await expectNoViolations(page, "environments");
      await sidebar.getByRole("tab", { name: "History" }).click();
      await expectNoViolations(page, "history");

      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
      await expectNoViolations(page, "settings dialog");
      await page.keyboard.press("Escape");

      // A populated tree, its menu, and the remaining dialogs.
      const request = newRequestDef({ url: `${echo.httpUrl}/echo` });
      await page.evaluate(async (request) => {
        const { api } = window as unknown as AppWindow;
        const col = await api.items.createCollection("Pets API");
        const folder = await api.items.create({ parentId: col.id, kind: "folder", name: "Owners" });
        await api.items.create({
          parentId: folder.id,
          kind: "request",
          name: "List owners",
          request,
        });
        await api.items.create({ parentId: col.id, kind: "request", name: "List pets", request });
      }, request);
      await page.reload();
      await sidebar.getByRole("tab", { name: "Collections" }).click();
      await expect(page.getByRole("tree", { name: "Collections" })).toContainText("Pets API");
      await expectNoViolations(page, "collection tree");
      await page.getByRole("button", { name: "Actions for Pets API" }).click();
      await expectNoViolations(page, "collection menu");
      await page.keyboard.press("Escape");

      await sidebar.getByRole("tab", { name: "Envs" }).click();
      await page.getByRole("button", { name: "Edit Globals" }).click();
      await expectNoViolations(page, "environment editor");
      await page.keyboard.press("Escape");
      await sidebar.getByRole("tab", { name: "Collections" }).click();

      await page.getByRole("button", { name: "Import…" }).click();
      await expectNoViolations(page, "import dialog");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Code", exact: true }).click();
      await expectNoViolations(page, "code snippet dialog");
      await page.keyboard.press("Escape");

      // Tabs close from the keyboard: Delete on the focused tab.
      const openTabs = page.getByRole("tablist", { name: "Open requests" }).getByRole("tab");
      const before = await openTabs.count();
      await page.keyboard.press("Control+t");
      await expect(openTabs).toHaveCount(before + 1);
      await openTabs.last().focus();
      await page.keyboard.press("Delete");
      await expect(openTabs).toHaveCount(before);

      await page.keyboard.press("Control+k");
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoViolations(page, "command palette");
      await page.keyboard.press("Escape");
    } finally {
      await app.close();
      await echo.close();
    }
  });
}
