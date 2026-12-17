import { expect, test, type Page } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { launchApp, newUserDataDir } from "./helpers";

let echo: EchoServer;
test.beforeAll(async () => {
  echo = await startEchoServer();
});
test.afterAll(async () => {
  await echo.close();
});

async function send(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("collection, assertion, environment, cURL import and code snippet", async () => {
  const { app, page } = await launchApp();
  try {
    // Create a collection and a request inside it.
    await page.getByRole("button", { name: "New collection" }).click();
    await page.getByLabel("New collection name").fill("Happy path");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const tree = page.getByRole("tree", { name: "Collections" });
    await expect(tree).toContainText("Happy path");
    await page.getByRole("button", { name: "Actions for Happy path" }).click();
    await page.screenshot({ path: "test-results/tree-menu.png" });
    await page.getByRole("menuitem", { name: "New request here" }).click();
    const rename = tree.getByLabel("Name");
    await rename.fill("Echo");
    await rename.press("Enter");
    await expect(tree).toContainText("Echo");

    // Point it at the echo server through a variable that isn't defined yet.
    await page.getByLabel("Request URL").fill("{{baseUrl}}/echo?who=e2e");
    await expect(page.getByRole("status").filter({ hasText: "unresolved" })).toContainText(
      "baseUrl",
    );

    // Add an assertion on the status code.
    await page
      .getByRole("tab", { name: /^Assertions/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Add assertion" }).click();
    await expect(page.getByLabel("Assertion 1 expected")).toHaveValue("200");

    // Define baseUrl in a new environment and make it active.
    await page.getByRole("tab", { name: "Envs" }).click();
    await page.getByRole("button", { name: "New environment" }).click();
    await page.getByLabel("New environment name").fill("Local");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const envDialog = page.getByRole("dialog", { name: "Environment: Local" });
    await envDialog.getByLabel("Variables key 1").fill("baseUrl");
    await envDialog.getByLabel("Value of baseUrl").fill(echo.httpUrl);
    await page.screenshot({ path: "test-results/environment-editor.png" });
    await envDialog.getByRole("button", { name: "Save" }).click();
    await expect(envDialog).toBeHidden();
    await page.getByLabel("Active environment").selectOption({ label: "Local" });
    await expect(page.getByRole("status").filter({ hasText: "unresolved" })).toHaveCount(0);

    // Send: 200 and a passing assertion.
    await send(page);
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    await expect(page.getByRole("button", { name: "1/1 assertions passed" })).toBeVisible();
    await page.getByRole("button", { name: "1/1 assertions passed" }).click();
    await expect(page.getByTestId("assertion-result")).toHaveAttribute("data-passed", "true");
    await page.screenshot({ path: "test-results/assertions.png" });

    // Change the variable and resend: the new value is used.
    await page.getByRole("button", { name: "Edit Local" }).click();
    await envDialog.getByLabel("Variables key 2").fill("who");
    await envDialog.getByLabel("Value of who").fill("from-env");
    await envDialog.getByRole("button", { name: "Save" }).click();
    await expect(envDialog).toBeHidden();
    await page.getByLabel("Request URL").fill("{{baseUrl}}/echo?who={{who}}");
    await send(page);
    await page.getByRole("tab", { name: "Raw" }).click();
    await expect(page.getByRole("textbox", { name: "Response body" })).toContainText(
      '"who":"from-env"',
    );
    await page.keyboard.press("Control+s");

    // Import a cURL command through the Import dialog: it opens in a new tab.
    await page.getByRole("tab", { name: "Collections" }).click();
    await page.getByRole("button", { name: "Import…" }).click();
    const importDialog = page.getByRole("dialog", { name: "Import" });
    await importDialog
      .getByLabel("Text to import")
      .fill(`curl -X POST '${echo.httpUrl}/echo' -H 'X-From: curl' -d '{"a":1}'`);
    await importDialog.getByRole("button", { name: "Import pasted text" }).click();
    await expect(importDialog).toBeHidden();
    await expect(page.getByLabel("HTTP method")).toHaveValue("POST");
    await expect(page.getByLabel("Request URL")).toHaveValue(`${echo.httpUrl}/echo`);
    await send(page);
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");

    // Generate a code snippet for it.
    await page.getByRole("button", { name: "Code", exact: true }).click();
    const codeDialog = page.getByRole("dialog", { name: "Code snippet" });
    await expect(codeDialog.getByTestId("code-snippet")).toContainText(`curl -X POST`);
    await expect(codeDialog.getByTestId("code-snippet")).toContainText("X-From: curl");
    await codeDialog.getByLabel("Language").selectOption("python");
    await expect(codeDialog.getByTestId("code-snippet")).toContainText("import requests");
    await page.screenshot({ path: "test-results/happy-path.png" });
    await codeDialog.getByRole("button", { name: "Close" }).click();

    // The command palette finds the saved request.
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("combobox", { name: "Search requests and actions" });
    await palette.fill("echo");
    await expect(page.getByRole("option", { name: /GET Echo/ })).toBeVisible();
    await palette.press("Escape");
  } finally {
    await app.close();
  }
});

test("secret environment values are masked in history and survive a restart", async () => {
  const dir = newUserDataDir();
  let { app, page } = await launchApp(dir);
  // Without an OS keyring (Linux CI runners use Electron's "basic_text" fallback) the app
  // keeps secrets in memory for the session only, so they must not survive a restart.
  const encrypts = await app.evaluate(({ safeStorage }) => {
    if (!safeStorage.isEncryptionAvailable()) return false;
    const backend =
      process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : undefined;
    return backend !== "basic_text";
  });
  try {
    await page.getByRole("tab", { name: "Envs" }).click();
    await page.getByRole("button", { name: "Edit Globals" }).click();
    const dialog = page.getByRole("dialog", { name: "Globals" });
    await dialog.getByLabel("Variables key 1").fill("token");
    await dialog.getByLabel("Value of token").fill("e2e-secret-value");
    await dialog.getByLabel("token is secret").check();
    await dialog.getByRole("button", { name: "Save" }).click();
    // The first secret save goes through the macOS Keychain, which can take a while on CI.
    await expect(dialog).toBeHidden({ timeout: 20_000 });

    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo`);
    await page
      .getByRole("tab", { name: /^Headers/ })
      .first()
      .click();
    await page.getByLabel("Headers key 1").fill("X-Token");
    await page.getByLabel("Headers value 1").fill("{{token}}");
    await send(page);
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");

    await page.getByRole("tab", { name: "History" }).click();
    await page.getByTestId("history-entry").first().click();
    await page.getByRole("tab", { name: "Request", exact: true }).click();
    const requestHeaders = page.getByRole("table", { name: "Request headers" });
    await expect(requestHeaders).toContainText("••••••");
    await expect(requestHeaders).not.toContainText("e2e-secret-value");
  } finally {
    await app.close();
  }

  // The database file never holds the secret in plain text.
  const db = readFileSync(join(dir, "dispatch.db"));
  expect(db.includes(Buffer.from("e2e-secret-value"))).toBe(false);

  // safeStorage kept it, encrypted, for the next start; without a keyring it is gone.
  ({ app, page } = await launchApp(dir));
  try {
    await page.getByRole("tab", { name: "Envs" }).click();
    await page.getByRole("button", { name: "Edit Globals" }).click();
    await expect(page.getByLabel("Secret value of token")).toHaveValue(
      encrypts ? "e2e-secret-value" : "",
    );
  } finally {
    await app.close();
  }
});

test("GraphQL mode fetches the schema and highlights errors", async () => {
  const { app, page } = await launchApp();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.getByLabel("HTTP method").selectOption("POST");
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/graphql`);
    await page.getByRole("tab", { name: /^Body/ }).click();
    await page.getByRole("radio", { name: "GraphQL" }).check();
    await page.getByRole("button", { name: "Fetch schema" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Schema from" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh schema" })).toBeVisible();

    const editor = page.getByRole("textbox", { name: "GraphQL query" });
    await editor.click();
    await page.keyboard.type("{ nope }");
    // Validation against the fetched schema marks the unknown field.
    await expect(page.locator(".cm-lintRange-error").first()).toBeVisible();
    await send(page);
    await expect(page.getByTestId("response-status")).toHaveText(/^(200|400)/);
    await expect(page.getByTestId("graphql-errors")).toContainText("nope");
    await page.screenshot({ path: "test-results/graphql.png" });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});

test("pasting a cURL command into the URL bar replaces the request", async () => {
  const { app, page } = await launchApp();
  try {
    const url = page.getByLabel("Request URL");
    await url.focus();
    await url.evaluate((el, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, `curl -X PUT '${echo.httpUrl}/echo?x=1' -H 'X-Pasted: yes' --data-raw 'hello'`);
    await expect(page.getByLabel("HTTP method")).toHaveValue("PUT");
    await expect(url).toHaveValue(`${echo.httpUrl}/echo?x=1`);
    await expect(page.getByRole("status").filter({ hasText: "Imported from cURL" })).toBeVisible();
    await page
      .getByRole("tab", { name: /^Headers/ })
      .first()
      .click();
    await expect(page.getByLabel("Headers value 1")).toHaveValue("yes");
  } finally {
    await app.close();
  }
});
