import { expect, test, type Page } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { newRequestDef, type RequestDef } from "@dispatch/shared";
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

/** The value of a Globals variable, read through the app's bridge. */
async function globalValue(page: Page, key: string): Promise<string | undefined> {
  return page.evaluate(async (key) => {
    const { api } = window as unknown as AppWindow;
    const state = await api.environments.state();
    const globals = state.environments.find((e) => e.id === state.globalsId);
    return globals?.variables.find((v) => v.key === key)?.value;
  }, key);
}

test("captures a value from one response and uses it in the next request", async () => {
  const dir = newUserDataDir();
  const { app, page } = await launchApp(dir);
  try {
    // "Login" hands out a new token on every send; "Me" sends it back and records what it got.
    const defs: { name: string; request: RequestDef }[] = [
      { name: "Login", request: newRequestDef({ url: `${echo.httpUrl}/echo?token={{$uuid}}` }) },
      {
        name: "Me",
        request: newRequestDef({
          url: `${echo.httpUrl}/echo?auth={{token}}`,
          captures: [
            { id: "c1", enabled: true, source: "jsonpath", path: "$.query.auth", variable: "seen" },
          ],
        }),
      },
    ];
    await page.evaluate(async (defs) => {
      const { api } = window as unknown as AppWindow;
      const col = await api.items.createCollection("Chaining e2e");
      for (const d of defs) {
        await api.items.create({ parentId: col.id, kind: "request", ...d });
      }
    }, defs);
    await page.reload();

    // Add the capture in the editor, send, and see the value saved.
    await page.getByRole("treeitem", { name: /Login/ }).click();
    const sections = page.getByRole("tablist", { name: "Request sections" });
    await sections.getByRole("tab", { name: /^Capture/ }).click();
    await page.getByRole("button", { name: "Add capture" }).click();
    await page.getByLabel("Capture 1 path").fill("$.query.token");
    await page.getByLabel("Capture 1 variable").fill("token");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");

    await page
      .getByRole("tablist", { name: "Response views" })
      .getByRole("tab", { name: /^Captured/ })
      .click();
    const captured = page.getByTestId("capture-result");
    await expect(captured).toHaveAttribute("data-passed", "true");
    await expect(captured).toContainText('Saved {{token}} in "Globals"');
    const first = await globalValue(page, "token");
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    await expect(captured).toContainText(first!);
    await page.screenshot({ path: "test-results/captured.png" });
    await page.keyboard.press("Control+s");

    // Run the collection: Me receives the token Login captured in the same run.
    await page.getByRole("button", { name: "Actions for Chaining e2e" }).click();
    await page.getByRole("menuitem", { name: "Run…" }).click();
    const dialog = page.getByRole("dialog", { name: "Run Chaining e2e" });
    await dialog.getByRole("button", { name: "Run", exact: true }).click();
    await expect(dialog.getByTestId("run-summary")).toContainText("2 passed");
    const rows = dialog.getByTestId("run-entry");
    await expect(rows.nth(0)).toContainText("Captured {{token}}");
    await expect(rows.nth(1)).toContainText("Captured {{seen}}");

    const token = await globalValue(page, "token");
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(token).not.toBe(first);
    expect(await globalValue(page, "seen")).toBe(token);
    await page.screenshot({ path: "test-results/chaining.png" });
  } finally {
    await app.close();
  }
});
