import { useState } from "react";
import { FONT_SIZES, type Theme } from "../../../../common/settings";
import { Modal } from "../../components/Modal";
import { useAuthStore } from "../../store/useAuthStore";
import { useSettingsStore } from "../../store/useSettingsStore";
import btn from "../../components/Button.module.css";
import styles from "./Settings.module.css";

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "Match the system" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];
const HISTORY_LIMITS = [100, 250, 500, 1_000, 2_500, 5_000];

type Props = { onClose: () => void; onSignIn: () => void };

/** Preferences. Every change is saved as soon as it's made. */
export function SettingsDialog({ onClose, onSignIn }: Props): JSX.Element {
  const settings = useSettingsStore((s) => s.settings);
  const error = useSettingsStore((s) => s.error);
  const update = useSettingsStore((s) => s.update);
  const cloud = useAuthStore((s) => s.cloud);
  const [timeout, setTimeoutText] = useState(String(settings.defaultTimeoutMs / 1000));
  const [timeoutError, setTimeoutError] = useState<string | null>(null);

  const saveTimeout = (): void => {
    const seconds = Number(timeout);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 600) {
      setTimeoutError("Enter a number of seconds from 0 to 600.");
      return;
    }
    setTimeoutError(null);
    void update({ defaultTimeoutMs: Math.round(seconds * 1000) });
  };

  return (
    <Modal
      title="Settings"
      onClose={onClose}
      footer={
        <button type="button" className={`${btn.button} ${btn.primary}`} onClick={onClose}>
          Done
        </button>
      }
    >
      <div className={styles.sections}>
        <fieldset className={styles.section}>
          <legend>Appearance</legend>
          <div role="radiogroup" aria-label="Theme" className={styles.options}>
            {THEMES.map((t) => (
              <label key={t.value} className={styles.option}>
                <input
                  type="radio"
                  name="theme"
                  value={t.value}
                  checked={settings.theme === t.value}
                  onChange={() => void update({ theme: t.value })}
                />
                {t.label}
              </label>
            ))}
          </div>
          <label className={btn.field}>
            Font size
            <select
              className={btn.select}
              value={settings.fontSize}
              onChange={(e) => void update({ fontSize: Number(e.target.value) })}
            >
              {FONT_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} px{n === 14 ? " (default)" : ""}
                </option>
              ))}
            </select>
          </label>
        </fieldset>

        <fieldset className={styles.section}>
          <legend>New requests</legend>
          <label className={btn.field}>
            Timeout in seconds (0 for none)
            <input
              className={btn.input}
              inputMode="decimal"
              value={timeout}
              aria-invalid={timeoutError ? true : undefined}
              aria-describedby={timeoutError ? "timeout-error" : undefined}
              onChange={(e) => setTimeoutText(e.target.value)}
              onBlur={saveTimeout}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveTimeout();
              }}
            />
          </label>
          {timeoutError && (
            <div id="timeout-error" role="alert" className={btn.error}>
              {timeoutError}
            </div>
          )}
          <label className={styles.option}>
            <input
              type="checkbox"
              checked={settings.verifyTlsDefault}
              onChange={(e) => void update({ verifyTlsDefault: e.target.checked })}
            />
            Verify TLS certificates
          </label>
          <p className={styles.note}>Saved requests keep their own settings.</p>
        </fieldset>

        <fieldset className={styles.section}>
          <legend>History</legend>
          <label className={btn.field}>
            Keep the last
            <select
              className={btn.select}
              value={settings.historyLimit}
              onChange={(e) => void update({ historyLimit: Number(e.target.value) })}
            >
              {HISTORY_LIMITS.map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()} sends
                </option>
              ))}
            </select>
          </label>
        </fieldset>

        <fieldset className={styles.section}>
          <legend>Account</legend>
          {!cloud.configured ? (
            <p className={styles.note}>
              This build has no sync server, so everything stays on this device.
            </p>
          ) : cloud.user ? (
            <div className={styles.account}>
              <span>
                Signed in as <strong>{cloud.user.email}</strong>
              </span>
              <button
                type="button"
                className={btn.button}
                onClick={() => void useAuthStore.getState().signOut()}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className={styles.account}>
              <span>Not signed in. Your Personal collections stay on this device.</span>
              <button type="button" className={btn.button} onClick={onSignIn}>
                Sign in…
              </button>
            </div>
          )}
        </fieldset>
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
