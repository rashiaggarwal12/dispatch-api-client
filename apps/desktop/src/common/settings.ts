import { z } from "zod";

export const ThemeSchema = z.enum(["system", "dark", "light"]);
export type Theme = z.infer<typeof ThemeSchema>;

export const FONT_SIZES = [12, 13, 14, 15, 16, 18, 20] as const;
/** The size the stylesheets are written for; other sizes zoom the window. */
export const BASE_FONT_SIZE = 14;

export const AppSettingsSchema = z.object({
  theme: ThemeSchema,
  /** Timeout for new requests, in ms (0 = none). */
  defaultTimeoutMs: z.number().int().min(0).max(600_000),
  /** Whether new requests verify TLS certificates. */
  verifyTlsDefault: z.boolean(),
  fontSize: z
    .number()
    .int()
    .refine((n) => (FONT_SIZES as readonly number[]).includes(n), "Unsupported font size."),
  /** How many sends history keeps. */
  historyLimit: z.number().int().min(10).max(5_000),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const SettingsUpdateSchema = AppSettingsSchema.partial().strict();
export type SettingsUpdate = z.infer<typeof SettingsUpdateSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "system",
  defaultTimeoutMs: 30_000,
  verifyTlsDefault: true,
  fontSize: BASE_FONT_SIZE,
  historyLimit: 500,
};

/** Stored settings over the defaults; a value that no longer validates falls back to its default. */
export function readSettings(stored: unknown): AppSettings {
  const out: AppSettings = { ...DEFAULT_APP_SETTINGS };
  if (!stored || typeof stored !== "object") return out;
  const shape = AppSettingsSchema.shape;
  for (const key of Object.keys(shape) as (keyof AppSettings)[]) {
    const parsed = shape[key].safeParse((stored as Record<string, unknown>)[key]);
    // The key and its schema come from the same shape, so the value fits.
    if (parsed.success) (out as Record<keyof AppSettings, unknown>)[key] = parsed.data;
  }
  return out;
}
