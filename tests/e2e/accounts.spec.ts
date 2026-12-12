import { expect, test } from "@playwright/test";
import { launchApp } from "./helpers";

// These run without signing in, so they never reach the network. The sign-in URL points at a
// port nothing listens on, just to have a configured build.
const cloudEnv = {
  VITE_SUPABASE_URL: "http://127.0.0.1:9",
  VITE_SUPABASE_ANON_KEY: "test-anon-key",
  VITE_API_BASE_URL: "http://127.0.0.1:9",
};

test("signed out: local only, with a sign-in dialog", async () => {
  const { app, page } = await launchApp(undefined, { env: cloudEnv });
  try {
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveText("Local only");
    await expect(
      page.getByText("You're not signed in, so collections stay on this device."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign in to share them with a team." }).click();
    await expect(page.getByRole("dialog", { name: "Sign in to Dispatch" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to Dispatch" });
    await expect(dialog.getByLabel("Email")).toBeFocused();
    await expect(dialog.getByLabel("Password")).toBeVisible();
    await dialog.getByRole("button", { name: "Email me a code instead" }).click();
    await expect(dialog.getByLabel("Password")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Create an account" }).click();
    await expect(page.getByRole("dialog", { name: "Create a Dispatch account" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Signed out, the workspace switcher isn't shown and collections are Personal.
    await expect(page.getByLabel("Workspace", { exact: true })).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("an invite link opened while signed out asks to sign in", async () => {
  const token = "x".repeat(43);
  const { app, page } = await launchApp(undefined, {
    env: cloudEnv,
    args: [`dispatch://invite/${token}`],
  });
  try {
    const dialog = page.getByRole("dialog", { name: "Sign in to Dispatch" });
    await expect(dialog).toContainText("Sign in to join the workspace you were invited to.");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Sign in to join" })).toBeVisible();
  } finally {
    await app.close();
  }
});

test("without a configured project there is no sign-in", async () => {
  const { app, page } = await launchApp(undefined, { env: { DISPATCH_CLOUD: "off" } });
  try {
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveText("Local only");
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  } finally {
    await app.close();
  }
});
