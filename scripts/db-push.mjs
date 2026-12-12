// Apply supabase/migrations to the database in DATABASE_URL (from .env), using the Supabase CLI.
// No Docker needed: `supabase db push --db-url` talks to the hosted database directly.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Add it to .env (see .env.example).");
  process.exit(1);
}
// Run pnpm's own script through node (set by `pnpm db:push`), so no shell ever sees the URL and
// its password needs no quoting.
const pnpm = process.env.npm_execpath;
if (!pnpm || (!pnpm.endsWith(".js") && !pnpm.endsWith(".cjs"))) {
  console.error("Run this through pnpm: pnpm db:push");
  process.exit(1);
}
const result = spawnSync(
  process.execPath,
  [pnpm, "dlx", "supabase", "db", "push", "--db-url", url, "--yes"],
  {
    stdio: "inherit",
  },
);
process.exit(result.status ?? 1);
