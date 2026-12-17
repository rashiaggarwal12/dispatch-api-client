import { expect, test } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { newKeyValue, newRequestDef } from "@dispatch/shared";
import type { DispatchApi } from "../../apps/desktop/src/preload/api-types";
import { launchApp, newUserDataDir } from "./helpers";

type AppWindow = Window & { api: DispatchApi };

let echo: EchoServer;
test.beforeAll(async () => {
  echo = await startEchoServer();
});
test.afterAll(async () => {
  await echo.close();
});

test("compares a response with an earlier one from history", async () => {
  const { app, page } = await launchApp(newUserDataDir());
  try {
    // The echo server returns the request's headers, so a fresh header value changes one line.
    const request = newRequestDef({
      url: `${echo.httpUrl}/echo`,
      headers: [newKeyValue("X-Run", "{{$uuid}}")],
    });
    await page.evaluate(async (request) => {
      const { api } = window as unknown as AppWindow;
      const col = await api.items.createCollection("Diff e2e");
      await api.items.create({ parentId: col.id, kind: "request", name: "Echo", request });
    }, request);
    await page.reload();
    await page.getByRole("treeitem", { name: /Echo/ }).click();

    const send = page.getByRole("button", { name: "Send", exact: true });
    const views = page.getByRole("tablist", { name: "Response views" });
    await send.click();
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    await views.getByRole("tab", { name: "Diff" }).click();
    await expect(page.getByTestId("diff-empty")).toContainText("no earlier response");

    await send.click();
    await expect(page.getByTestId("diff-stats")).toHaveText("+1 −1 lines");
    await expect(page.getByTestId("diff-summary")).toContainText("200 OK (same)");
    const changed = page.locator('[data-testid="diff-line"]:not([data-type="equal"])');
    await expect(changed).toHaveCount(2);
    await expect(changed.nth(0)).toHaveAttribute("data-type", "remove");
    await expect(changed.nth(0)).toContainText('"x-run"');
    await expect(changed.nth(1)).toHaveAttribute("data-type", "add");
    // Unchanged lines far from the change are folded and can be shown.
    const fold = page.getByRole("button", { name: /Show \d+ unchanged lines/ }).first();
    await expect(fold).toBeVisible();
    const before = await page.getByTestId("diff-line").count();
    await fold.click();
    await expect.poll(() => page.getByTestId("diff-line").count()).toBeGreaterThan(before);
    // The diff scrolls inside the response pane; the window itself never scrolls.
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight),
    ).toBe(true);
    await page.screenshot({ path: "test-results/diff.png" });
    await changed.nth(0).scrollIntoViewIfNeeded();
    await page
      .getByRole("table", { name: "Body differences" })
      .screenshot({ path: "test-results/diff-body.png" });

    // Headers that change on every response, like Date, are hidden by default.
    await expect(
      page.getByTestId("header-change").filter({ has: page.locator("td", { hasText: /^date$/i }) }),
    ).toHaveCount(0);

    // A third send: the picker lists both earlier responses, newest first.
    await send.click();
    const picker = page.getByLabel("Earlier response to compare with");
    await expect(picker.locator("option")).toHaveCount(2);
    await picker.selectOption({ index: 1 });
    await expect(page.getByTestId("diff-stats")).toHaveText("+1 −1 lines");
  } finally {
    await app.close();
  }
});
