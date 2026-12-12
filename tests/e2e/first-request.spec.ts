import { expect, test } from "@playwright/test";
import { startEchoServer } from "@dispatch/echo-server";
import { launchApp } from "./helpers";

test("sends a request to the echo server and shows the response", async () => {
  const echo = await startEchoServer();
  const { app, page } = await launchApp();
  try {
    await page.getByLabel("Request URL").fill(`${echo.httpUrl}/echo?hello=world`);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("response-status")).toHaveText("200 OK");
    // JSON responses show in the <json-viewer> tree (Playwright selectors pierce its shadow root).
    await expect(page.getByTestId("json-viewer").locator(".tree")).toContainText('"world"');
    await expect(page.getByTestId("status-line")).toContainText(/\d+ ms/);
    await expect(page.getByRole("contentinfo")).toContainText("v0.1.0");
    await page.screenshot({ path: "test-results/first-request.png" });

    await page.getByLabel("Request URL").fill("http://127.0.0.1:1/nothing");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("response-error")).toContainText("ECONNREFUSED");
  } finally {
    await app.close();
    await echo.close();
  }
});
