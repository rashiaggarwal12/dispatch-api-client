import { create } from "zustand";
import { newRequestDef, type RequestDef } from "@dispatch/shared";
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type SettingsUpdate,
} from "../../../common/settings";
import { errorMessage } from "../lib/errors";

type SettingsState = {
  settings: AppSettings;
  error: string | null;
  load: () => Promise<void>;
  update: (update: SettingsUpdate) => Promise<void>;
};

/** App preferences. Main stores them and applies the theme and font size. */
export const useSettingsStore = create<SettingsState>()((set) => ({
  settings: DEFAULT_APP_SETTINGS,
  error: null,
  load: async () => {
    try {
      set({ settings: await window.api.settings.get(), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
  update: async (update) => {
    try {
      set({ settings: await window.api.settings.update(update), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
}));

/** A new request using the default timeout and TLS setting from Settings. */
export function newDefaultRequest(overrides: Partial<RequestDef> = {}): RequestDef {
  const { defaultTimeoutMs, verifyTlsDefault } = useSettingsStore.getState().settings;
  const def = newRequestDef(overrides);
  return {
    ...def,
    settings: { ...def.settings, timeoutMs: defaultTimeoutMs, verifyTls: verifyTlsDefault },
  };
}
