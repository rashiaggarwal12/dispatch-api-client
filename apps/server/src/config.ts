import { z } from "zod";

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  HOST: z.string().default("127.0.0.1"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  SUPABASE_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  /** Only for projects still on the legacy shared-secret (HS256) JWT signing. */
  SUPABASE_JWT_SECRET: z.string().min(1).optional(),
  APP_INVITE_BASE_URL: z.string().min(1).default("dispatch://invite"),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Read the config from the environment. Throws a readable error listing what is missing. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = ConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid server configuration:\n  ${problems.join("\n  ")}`);
  }
  return parsed.data;
}
