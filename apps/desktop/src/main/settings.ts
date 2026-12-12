import { readSettings, type AppSettings } from "../common/settings";
import type { LocalStore } from "./store";

export const SETTINGS_KEY = "app-settings";

export function loadSettings(store: LocalStore): AppSettings {
  return readSettings(store.kv.get(SETTINGS_KEY));
}
