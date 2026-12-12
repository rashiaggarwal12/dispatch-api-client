import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DispatchApi } from "../../apps/desktop/src/preload/api-types";
import { launchApp } from "./helpers";

type AppWindow = Window & { api: DispatchApi };
/** The part of postgres.js this test uses; the package lives in the server's dependencies. */
type Sql = (<T>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T[]>) & {
  end(): Promise<void>;
};

/**
 * Two app instances, signed in as two real Supabase users, syncing through a running API.
 * Skipped unless these are set (see docs/PENDING_VERIFICATION.md):
 *   DISPATCH_LIVE_API_URL, DISPATCH_LIVE_A_EMAIL, DISPATCH_LIVE_A_PASSWORD,
 *   DISPATCH_LIVE_B_EMAIL, DISPATCH_LIVE_B_PASSWORD, and DATABASE_URL (to inspect the database).
 * DISPATCH_LIVE_MAX_LATENCY_MS (default 4000) is how long an edit may take to reach the other
 * instance. Raise it when the API runs far from the database, e.g. locally against a distant
 * Supabase region.
 */
const env = process.env;
const live =
  !!env["DISPATCH_LIVE_API_URL"] &&
  !!env["DISPATCH_LIVE_A_EMAIL"] &&
  !!env["DISPATCH_LIVE_B_EMAIL"] &&
  !!env["DATABASE_URL"];

function maxLatencyMs(): number {
  const raw = env["DISPATCH_LIVE_MAX_LATENCY_MS"];
  if (raw === undefined || raw === "") return 4_000;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`DISPATCH_LIVE_MAX_LATENCY_MS must be a positive number of ms, got "${raw}".`);
  }
  return ms;
}

test.describe("live sync between two instances", () => {
  test.skip(!live, "needs DISPATCH_LIVE_* credentials and a running API");
  test.setTimeout(180_000);

  async function signIn(page: Page, email: string, password: string): Promise<void> {
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to Dispatch" });
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByLabel("Password").fill(password);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel("Workspace", { exact: true })).toBeVisible();
  }

  async function renameCollection(page: Page, from: string, to: string): Promise<void> {
    await page.getByRole("button", { name: `Actions for ${from}` }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const input = page.getByRole("tree", { name: "Collections" }).getByLabel("Name");
    await input.fill(to);
    await input.press("Enter");
  }

  test("edits reach the other instance, conflicts keep a copy, secrets stay local", async () => {
    const appEnv = { VITE_API_BASE_URL: env["DISPATCH_LIVE_API_URL"] as string };
    const a = await launchApp(undefined, { env: appEnv });
    const b = await launchApp(undefined, { env: appEnv });
    const suffix = Date.now().toString(36);
    const wsName = `Live ${suffix}`;
    try {
      await signIn(a.page, env["DISPATCH_LIVE_A_EMAIL"]!, env["DISPATCH_LIVE_A_PASSWORD"]!);
      await signIn(b.page, env["DISPATCH_LIVE_B_EMAIL"]!, env["DISPATCH_LIVE_B_PASSWORD"]!);

      // A makes a workspace with a collection, and invites B.
      await a.page.getByRole("button", { name: "Workspace actions" }).click();
      await a.page.getByRole("menuitem", { name: "New workspace…" }).click();
      await a.page.getByRole("dialog", { name: "New workspace" }).getByLabel("Name").fill(wsName);
      await a.page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(a.page.getByLabel("Workspace", { exact: true })).toHaveValue(/.+/);
      await a.page.getByRole("button", { name: "New collection" }).click();
      await a.page.getByLabel("New collection name").fill("Shared API");
      await a.page.getByRole("button", { name: "Create", exact: true }).click();

      await a.page.getByRole("button", { name: "Workspace actions" }).click();
      await a.page.getByRole("menuitem", { name: "Members and activity…" }).click();
      const panel = a.page.getByRole("dialog", { name: wsName });
      await panel.getByLabel("Email").fill(env["DISPATCH_LIVE_B_EMAIL"]!);
      await panel.getByRole("button", { name: "Create invite link" }).click();
      const link = (await panel.getByLabel("Invite link").textContent()) ?? "";
      expect(link).toMatch(/^dispatch:\/\/invite\//);
      await panel.getByRole("button", { name: "Close" }).click();

      // B joins with the link and gets the collection.
      await b.page.getByRole("button", { name: "Workspace actions" }).click();
      await b.page.getByRole("menuitem", { name: "Join with invite link…" }).click();
      await b.page
        .getByRole("dialog", { name: "Join a workspace" })
        .getByLabel("Invite link")
        .fill(link);
      await b.page.getByRole("button", { name: "Join", exact: true }).click();
      await expect(
        b.page.getByRole("status").filter({ hasText: `You joined ${wsName}` }),
      ).toBeVisible();
      const bTree = b.page.getByRole("tree", { name: "Collections" });
      await expect(bTree).toContainText("Shared API", { timeout: 15_000 });

      // An edit in A appears in B within about 3 s (2 s edit debounce + push + Realtime + pull).
      // A freshly started API's database connections are slower on their first queries,
      // so every edit is timed and the last one is held to the limit.
      const names = ["Shared API", "Shared API v1", "Shared API v2", "Shared API v3"];
      const latencies: number[] = [];
      for (let i = 1; i < names.length; i++) {
        await renameCollection(a.page, names[i - 1]!, names[i]!);
        const started = Date.now();
        await expect(bTree).toContainText(names[i]!, { timeout: 10_000 });
        latencies.push(Date.now() - started);
      }
      console.log(`edits reached the other instance in ${latencies.join(", ")} ms`);
      const limit = maxLatencyMs();
      expect(
        latencies.at(-1),
        `the last edit took longer than ${limit} ms (set DISPATCH_LIVE_MAX_LATENCY_MS to change)`,
      ).toBeLessThan(limit);

      // Both rename the same collection: one keeps its name, the other's becomes a copy.
      await renameCollection(a.page, "Shared API v3", "Renamed by A");
      await renameCollection(b.page, "Shared API v3", "Renamed by B");
      const aTree = a.page.getByRole("tree", { name: "Collections" });
      await expect(bTree).toContainText("(conflict copy)", { timeout: 15_000 });
      await expect(aTree).toContainText("(conflict copy)", { timeout: 15_000 });
      await expect(
        b.page.getByRole("alert").filter({ hasText: "was changed by someone else" }),
      ).toBeVisible();

      // A secret variable in a workspace environment never reaches the server.
      const secret = `live-secret-${suffix}`;
      await a.page.evaluate(async (value) => {
        const { api } = window as unknown as AppWindow;
        const env = await api.environments.create("Live env");
        await api.environments.save({
          ...env,
          variables: [
            { id: crypto.randomUUID(), key: "token", value, enabled: true, secret: true },
            {
              id: crypto.randomUUID(),
              key: "host",
              value: "api.test",
              enabled: true,
              secret: false,
            },
          ],
        });
      }, secret);
      await expect(
        b.page
          .getByRole("combobox", { name: "Active environment" })
          .locator("option", { hasText: "Live env" }),
      ).toHaveCount(1, { timeout: 15_000 });

      const serverDir = fileURLToPath(new URL("../../apps/server", import.meta.url));
      const req = createRequire(join(serverDir, "package.json"));
      const { default: postgres } = (await import(pathToFileURL(req.resolve("postgres")).href)) as {
        default: (url: string, opts: { prepare: boolean; max: number }) => Sql;
      };
      const sql = postgres(env["DATABASE_URL"]!, { prepare: false, max: 1 });
      try {
        const rows = await sql<{ data: string }>`
          SELECT e.data::text AS data FROM environments e JOIN workspaces w ON w.id = e.workspace_id
          WHERE w.name = ${wsName}`;
        expect(rows).toHaveLength(1);
        expect(rows[0]?.data).toContain('"host"');
        expect(rows[0]?.data).not.toContain(secret);
        const leaks = await sql<{ n: number }>`
          SELECT count(*)::int AS n FROM (
            SELECT data::text AS t FROM items UNION ALL SELECT data::text FROM environments
            UNION ALL SELECT summary FROM sync_events) x
          WHERE t LIKE ${`%${secret}%`}`;
        expect(leaks[0]?.n).toBe(0);
      } finally {
        await sql.end();
      }
      // A still has the value locally.
      const local = await a.page.evaluate(async () => {
        const s = await (window as unknown as AppWindow).api.environments.state();
        return s.environments.find((e) => e.name === "Live env")?.variables[0]?.value;
      });
      expect(local).toBe(secret);
    } finally {
      await a.app.close();
      await b.app.close();
    }
  });
});
