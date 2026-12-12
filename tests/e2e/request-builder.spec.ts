import { expect, test, type Page } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { launchApp, newUserDataDir } from "./helpers";

let echo: EchoServer;
test.beforeAll(async () => {
  echo = await startEchoServer();
});
test.afterAll(async () => {
  await echo.close();
});

const tabs = (page: Page) => page.getByRole("tablist", { name: "Open requests" }).getByRole("tab");

async function send(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("tabs, drafts and saved requests survive a restart", async () => {
  const dir = newUserDataDir();
  let { app, page } = await launchApp(dir);
  try {
    // The URL and the params table stay in sync.
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo?a=1&b=two`);
    await expect(page.getByLabel("Query params key 1")).toHaveValue("a");
    await expect(page.getByLabel("Query params value 2")).toHaveValue("two");
    await page.getByLabel("Query params value 1").fill("10");
    await expect(page.getByLabel("Request URL")).toHaveValue(`${echo.httpUrl}/echo?a=10&b=two`);

    // Save the first tab into a new collection.
    await page.keyboard.press("Control+s");
    const dialog = page.getByRole("dialog", { name: "Save request" });
    await dialog.getByLabel("Name", { exact: true }).fill("Echo params");
    await dialog.getByLabel("New collection name").fill("E2E collection");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(tabs(page).first()).toContainText("Echo params");
    await expect(tabs(page).first().getByLabel("Unsaved changes")).toHaveCount(0);
    await expect(page.getByRole("tree", { name: "Collections" })).toContainText("Echo params");

    // A second, unsaved tab.
    await page.keyboard.press("Control+t");
    await expect(tabs(page)).toHaveCount(2);
    await page.getByLabel("HTTP method").selectOption("POST");
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo?draft=1`);
    await expect(tabs(page).nth(1).getByLabel("Unsaved changes")).toHaveCount(1);
    await page.waitForTimeout(700); // let the debounced session save run
  } finally {
    await app.close();
  }

  ({ app, page } = await launchApp(dir));
  try {
    await expect(tabs(page)).toHaveCount(2);
    await expect(tabs(page).first()).toContainText("Echo params");
    await expect(tabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(tabs(page).nth(1).getByLabel("Unsaved changes")).toHaveCount(1);
    await expect(page.getByLabel("HTTP method")).toHaveValue("POST");
    await expect(page.getByLabel("Request URL")).toHaveValue(`${echo.httpUrl}/echo?draft=1`);
    await tabs(page).first().click();
    await expect(page.getByLabel("Request URL")).toHaveValue(`${echo.httpUrl}/echo?a=10&b=two`);
    await page.screenshot({ path: "test-results/tabs-restored.png" });
  } finally {
    await app.close();
  }
});

test("builds bodies and auth, and shows every response view", async () => {
  const { app, page } = await launchApp();
  try {
    await page.getByLabel("HTTP method").selectOption("POST");
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo`);

    await page
      .getByRole("tab", { name: /^Headers/ })
      .first()
      .click();
    await page.getByLabel("Headers key 1").fill("X-Test");
    await page.getByLabel("Headers value 1").fill("yes");

    await page.getByRole("tab", { name: /^Auth/ }).click();
    await page.getByRole("combobox", { name: "Type" }).selectOption("bearer");
    await page.getByLabel("Token", { exact: true }).fill("tok-123");

    await page.getByRole("tab", { name: /^Body/ }).click();
    await page.getByRole("radio", { name: "JSON" }).check();
    await page.getByLabel("Request body").click();
    await page.keyboard.type('{"name":"Ada"}');
    await send(page);

    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    const tree = page.getByTestId("json-viewer").locator(".tree");
    await expect(tree).toContainText('"POST"');
    await expect(tree).toContainText('"Bearer tok-123"');
    await expect(tree).toContainText('"yes"');
    await expect(tree).toContainText('{\\"name\\":\\"Ada\\"}');

    await page.getByRole("tab", { name: "Raw" }).click();
    await expect(page.getByLabel("Response body")).toContainText('"x-test":"yes"');
    await page
      .getByRole("tab", { name: /^Headers/ })
      .last()
      .click();
    await expect(page.getByRole("table", { name: "Response headers" })).toContainText(
      "content-type",
    );
    await page.getByRole("tab", { name: "Timing" }).click();
    await expect(page.getByTestId("timing-total")).toHaveText(/\d+ ms/);
    await page.getByRole("tab", { name: "Request", exact: true }).click();
    await expect(page.getByRole("table", { name: "Request headers" })).toContainText(
      "Authorization",
    );

    // Form fields.
    await page.getByRole("radio", { name: "Form URL-encoded" }).check();
    await page.getByLabel("Form fields key 1").fill("city");
    await page.getByLabel("Form fields value 1").fill("New York");
    await send(page);
    await page.getByRole("tab", { name: "Pretty" }).click();
    await expect(tree).toContainText('"city=New+York"');

    // An image response is previewed.
    await page.getByLabel("HTTP method").selectOption("GET");
    await page.getByRole("radio", { name: "None" }).check();
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/image.png`);
    await send(page);
    await expect(page.getByRole("img", { name: /Response image/ })).toBeVisible();

    // History lists the sends and reopens one in a new tab with its response.
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByTestId("history-entry")).toHaveCount(3);
    await page.getByLabel("Search history").fill("image");
    await expect(page.getByTestId("history-entry")).toHaveCount(1);
    await page.getByTestId("history-entry").click();
    await expect(tabs(page)).toHaveCount(2);
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    await page.screenshot({ path: "test-results/request-builder.png" });
  } finally {
    await app.close();
  }
});

test("asks before closing a tab with unsaved changes", async () => {
  const { app, page } = await launchApp();
  try {
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo`);
    await page.keyboard.press("Control+t");
    await expect(tabs(page)).toHaveCount(2);
    await tabs(page).first().click();
    await page.keyboard.press("Control+w");
    const dialog = page.getByRole("dialog", { name: "Unsaved changes" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(tabs(page)).toHaveCount(2);
    await page.keyboard.press("Control+w");
    await dialog.getByRole("button", { name: "Don't save" }).click();
    await expect(tabs(page)).toHaveCount(1);
    // A clean tab closes without asking.
    await page.keyboard.press("Control+w");
    await expect(dialog).toBeHidden();
    await expect(tabs(page)).toHaveCount(1); // closing the last tab opens a fresh one
  } finally {
    await app.close();
  }
});
