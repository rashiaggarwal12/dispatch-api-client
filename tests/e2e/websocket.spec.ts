import { expect, test } from "@playwright/test";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { launchApp, newUserDataDir } from "./helpers";

let echo: EchoServer;
let wsUrl: string;
test.beforeAll(async () => {
  echo = await startEchoServer();
  wsUrl = echo.httpUrl.replace("http://", "ws://");
});
test.afterAll(async () => {
  await echo.close();
});

test("connects to a WebSocket, sends and receives messages, and closes", async () => {
  const { app, page } = await launchApp(newUserDataDir());
  try {
    // A ws:// URL turns the tab into a WebSocket request.
    await page.getByLabel("Request URL").fill(`${wsUrl}/ws?room=7`);
    await expect(page.getByLabel("HTTP method")).toHaveValue("WS");
    await expect(page.getByRole("button", { name: "Code" })).toBeDisabled();
    const sections = page.getByRole("tablist", { name: "Request sections" });
    await expect(sections.getByRole("tab", { name: /^Body/ })).toHaveCount(0);
    await sections.getByRole("tab", { name: /^Headers/ }).click();
    await page.getByLabel("Headers key 1").fill("X-Client");
    await page.getByLabel("Headers value 1").fill("e2e");

    const status = page.getByTestId("ws-status");
    const entries = page.getByTestId("ws-entry");
    const received = page.locator('[data-testid="ws-entry"][data-direction="in"]');
    const sent = page.locator('[data-testid="ws-entry"][data-direction="out"]');
    await expect(status).toHaveText("Not connected");
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(status).toHaveText("Connected");
    await expect(entries.first()).toContainText(`Connected to ${wsUrl}/ws?room=7`);
    // The server greets with the handshake it got, including our header.
    await expect(received.first()).toContainText('"x-client":"e2e"');

    // Send JSON with the button; the server echoes it back.
    await page.getByLabel("Message format").selectOption("json");
    await page.getByLabel("Message", { exact: true }).click();
    await page.keyboard.type('{"hello":"world"}');
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(sent).toHaveCount(1);
    await expect(received).toHaveCount(2);
    await received.nth(1).getByRole("button").click();
    await expect(received.nth(1).getByTestId("ws-entry-full")).toContainText('"hello": "world"');

    // Ctrl+Enter sends the message again.
    await page.getByLabel("Message", { exact: true }).click();
    await page.keyboard.press("Control+Enter");
    await expect(sent).toHaveCount(2);
    // Ctrl+Enter only sends: it doesn't add a line to the message.
    await expect(sent.nth(1)).toContainText('{"hello":"world"}');
    await expect(page.getByLabel("Message", { exact: true }).locator(".cm-line")).toHaveCount(1);
    await expect(page.getByLabel("2 sent, 3 received")).toBeVisible();
    await page.screenshot({ path: "test-results/websocket.png" });

    // A long burst keeps the log bounded.
    await page.getByLabel("Message format").selectOption("text");
    await page.getByLabel("Message", { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+a"); // select all: Cmd+A on macOS
    await page.keyboard.type("burst:2500");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText(/older entries were removed to keep the log short/)).toBeVisible();
    await expect(entries.last()).toContainText("message 2500");

    // The server closes the connection.
    await page.getByLabel("Message", { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+a"); // select all: Cmd+A on macOS
    await page.keyboard.type("close");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(status).toHaveText("Disconnected");
    await expect(entries.last()).toContainText("Closed by the server: 4000 — Closed by request");

    // Reconnect, then disconnect ourselves.
    await page.getByRole("button", { name: "Clear" }).click();
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(status).toHaveText("Connected");
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(status).toHaveText("Disconnected");
    await expect(entries.last()).toContainText("Disconnected: 1000 (normal closure)");

    // A refused handshake says why.
    await page.getByLabel("Request URL").fill(`${wsUrl}/ws/reject`);
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(status).toContainText("Not connected: The server answered 401 Unauthorized");

    // Choosing an HTTP method turns it back into an HTTP request with an http:// URL.
    await page.getByLabel("HTTP method").selectOption("GET");
    await expect(page.getByLabel("Request URL")).toHaveValue(`${echo.httpUrl}/ws/reject`);
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  } finally {
    await app.close();
  }
});
