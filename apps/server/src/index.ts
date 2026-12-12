import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildApp, safeUrl } from "./app.js";
import { supabaseVerifier } from "./auth/verifier.js";
import { scheduleEventCleanup } from "./cleanup.js";
import { loadConfig } from "./config.js";
import { PostgresRepository } from "./db/postgres.js";

// Values from the repository's .env, if there is one. Real environment variables win.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const repo = new PostgresRepository(config.DATABASE_URL);
const app = await buildApp({
  repo,
  verify: supabaseVerifier(config.SUPABASE_URL, config.SUPABASE_JWT_SECRET),
  version: process.env["npm_package_version"] ?? "0.1.0",
  inviteBaseUrl: config.APP_INVITE_BASE_URL,
  production: config.NODE_ENV === "production",
  logger: {
    level: config.NODE_ENV === "production" ? "info" : "debug",
    // No headers (Authorization) or bodies in request logs, and no invite tokens in URLs.
    serializers: {
      req: (req: { method: string; url: string; id: string }) => ({
        method: req.method,
        url: safeUrl(req.url),
        id: req.id,
      }),
    },
    redact: ["req.headers.authorization", "req.headers.cookie"],
  },
});

const stopCleanup = scheduleEventCleanup(repo, app.log);
const shutdown = async (): Promise<void> => {
  stopCleanup();
  await app.close();
  await repo.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await app.listen({ port: config.PORT, host: config.HOST });
