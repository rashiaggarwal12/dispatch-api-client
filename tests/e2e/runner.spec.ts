import { expect, test } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { newRequestDef, type Assertion, type RequestDef } from "@dispatch/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const status200: Assertion = {
  id: "a1",
  enabled: true,
  source: "status",
  operator: "eq",
  expected: "200",
};

test("runs a collection in order and exports the report", async () => {
  const dir = newUserDataDir();
  const { app, page } = await launchApp(dir);
  try {
    // Seed a collection through the app's own bridge: a pass, a failed assertion and an error.
    const defs: { name: string; folder: boolean; request: RequestDef }[] = [
      {
        name: "ok",
        folder: true,
        request: newRequestDef({ url: `${echo.httpUrl}/status/200`, assertions: [status200] }),
      },
      {
        name: "missing",
        folder: false,
        request: newRequestDef({ url: `${echo.httpUrl}/status/404`, assertions: [status200] }),
      },
      {
        name: "down",
        folder: false,
        request: newRequestDef({ url: "http://127.0.0.1:1/", assertions: [status200] }),
      },
    ];
    await page.evaluate(async (defs) => {
      const { api } = window as unknown as AppWindow;
      const col = await api.items.createCollection("Runner e2e");
      const folder = await api.items.create({ parentId: col.id, kind: "folder", name: "Users" });
      for (const d of defs) {
        await api.items.create({
          parentId: d.folder ? folder.id : col.id,
          kind: "request",
          name: d.name,
          request: d.request,
        });
      }
    }, defs);
    await page.reload();

    await page.getByRole("button", { name: "Actions for Runner e2e" }).click();
    await page.getByRole("menuitem", { name: "Run…" }).click();
    const dialog = page.getByRole("dialog", { name: "Run Runner e2e" });
    await expect(dialog).toContainText("Sends the 3 saved requests in order");
    await dialog.getByRole("button", { name: "Run", exact: true }).click();

    const summary = dialog.getByTestId("run-summary");
    await expect(summary).toContainText("1 passed, 1 failed, 1 error");
    await expect(summary).toContainText("1/2 assertions"); // the error never got a response to check
    const rows = dialog.getByTestId("run-entry");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute("data-outcome", "passed");
    await expect(rows.nth(0)).toContainText("Users / ok");
    await expect(rows.nth(1)).toHaveAttribute("data-outcome", "failed");
    await expect(rows.nth(1)).toContainText("404");
    await expect(rows.nth(1)).toContainText("Status equals 200");
    await expect(rows.nth(2)).toHaveAttribute("data-outcome", "error");
    await page.screenshot({ path: "test-results/runner.png" });

    // Stop on the first failure: the request after it is not run.
    await dialog.getByLabel("Stop on the first failure or error").check();
    await dialog.getByRole("button", { name: "Run again" }).click();
    await expect(summary).toContainText("1 passed, 1 failed, 0 errors, 1 not run");
    await expect(rows.nth(2)).toHaveAttribute("data-outcome", "cancelled");

    // Export: answer the native save dialog from the main process.
    const csvPath = join(dir, "report.csv");
    await app.evaluate(({ dialog: native }, filePath) => {
      native.showSaveDialog = (async () => ({ canceled: false, filePath })) as never;
    }, csvPath);
    await dialog.getByRole("button", { name: "Export CSV…" }).click();
    await expect(dialog.getByRole("status").filter({ hasText: "Saved" })).toContainText("CSV");
    const csv = readFileSync(csvPath, "utf8").split("\r\n");
    expect(csv[0]).toContain("Folder,Request,Method,URL,Outcome");
    expect(csv[1]).toContain("Users,ok,GET");
    expect(csv[2]).toContain("missing,GET");
    expect(csv[2]).toContain(",failed,404,");
    expect(csv[3]).toContain(",cancelled,");

    // The runs went through the normal send path, so they are in history.
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByTestId("history-entry").first()).toBeVisible();
  } finally {
    await app.close();
  }
});
