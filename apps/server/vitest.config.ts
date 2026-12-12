import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// SUPABASE_TEST_DB_URL for the integration tests may live in the repo-root .env.
const rootEnv = new URL("../../.env", import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
});
