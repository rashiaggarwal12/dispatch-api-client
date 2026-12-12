/** Where sync talks to. Public values only: the anon key is meant to ship inside the app. */
export type CloudConfig = { supabaseUrl: string; anonKey: string; apiBaseUrl: string };

/**
 * Read from the build (`VITE_*` in `.env`), with environment variables of the same name taking
 * precedence (used by tests). `DISPATCH_CLOUD=off` turns sync off. Returns null when incomplete,
 * and the app runs local-only.
 */
export function loadCloudConfig(
  env: Record<string, string | undefined> = process.env,
  built: Record<string, unknown> = import.meta.env,
): CloudConfig | null {
  if (env["DISPATCH_CLOUD"] === "off") return null;
  const pick = (key: string): string => {
    const fromBuild = built[key];
    return (env[key] || (typeof fromBuild === "string" ? fromBuild : "")).trim();
  };
  const supabaseUrl = pick("VITE_SUPABASE_URL");
  const anonKey = pick("VITE_SUPABASE_ANON_KEY");
  const apiBaseUrl = pick("VITE_API_BASE_URL");
  if (!supabaseUrl || !anonKey || !apiBaseUrl) return null;
  try {
    new URL(supabaseUrl);
    new URL(apiBaseUrl);
  } catch {
    return null;
  }
  return { supabaseUrl, anonKey, apiBaseUrl };
}
