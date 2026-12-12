import type { Tab } from "../../../../common/schemas";
import { useTabsStore } from "../../store/useTabsStore";
import btn from "../../components/Button.module.css";
import styles from "./SettingsEditor.module.css";

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function SettingsEditor({ tab }: { tab: Tab }): JSX.Element {
  const { updateDraft } = useTabsStore.getState();
  const s = tab.draft.settings;
  return (
    <div className={styles.settings}>
      <label className={btn.field}>
        Timeout (ms, 0 = none)
        <input
          className={btn.input}
          type="number"
          min={0}
          max={600000}
          step={1000}
          value={s.timeoutMs}
          onChange={(e) =>
            updateDraft(tab.id, (d) => {
              d.settings.timeoutMs = clampInt(e.target.value, 0, 600_000, d.settings.timeoutMs);
            })
          }
        />
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={s.followRedirects}
          onChange={(e) =>
            updateDraft(tab.id, (d) => {
              d.settings.followRedirects = e.target.checked;
            })
          }
        />
        Follow redirects
      </label>
      <label className={btn.field}>
        Maximum redirects
        <input
          className={btn.input}
          type="number"
          min={0}
          max={50}
          disabled={!s.followRedirects}
          value={s.maxRedirects}
          onChange={(e) =>
            updateDraft(tab.id, (d) => {
              d.settings.maxRedirects = clampInt(e.target.value, 0, 50, d.settings.maxRedirects);
            })
          }
        />
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={s.verifyTls}
          onChange={(e) =>
            updateDraft(tab.id, (d) => {
              d.settings.verifyTls = e.target.checked;
            })
          }
        />
        Verify TLS certificates
      </label>
    </div>
  );
}
