import { useMemo, useState } from "react";
import { CODEGEN_LANGUAGES, generateCode, type CodegenLanguage } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { CodeEditor } from "../../components/CodeEditor";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { ancestors, resolveForSnippet, useVariableContext } from "../../lib/variables";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";
import styles from "../import/ImportDialog.module.css";

type Props = { tab: Tab; onClose: () => void };

/** The current request as cURL, fetch, axios or Python, with variables resolved. */
export function CodeSnippetDialog({ tab, onClose }: Props): JSX.Element {
  const [language, setLanguage] = useState<CodegenLanguage>("curl");
  const [mask, setMask] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const ctx = useVariableContext(tab.itemId);
  const items = useTreeStore((s) => s.items);

  const code = useMemo((): { ok: true; text: string } | { ok: false; message: string } => {
    try {
      const resolved = resolveForSnippet(tab.draft, ctx, ancestors(items, tab.itemId));
      return {
        ok: true,
        text: generateCode(language, resolved.request, {
          parentAuths: resolved.parentAuths,
          secrets: resolved.secrets,
          mask,
        }),
      };
    } catch (err) {
      return { ok: false, message: errorMessage(err) };
    }
  }, [tab.draft, tab.itemId, ctx, items, language, mask]);

  const copy = (): void => {
    if (!code.ok) return;
    navigator.clipboard
      .writeText(code.text)
      .then(() => setNotice("Copied"))
      .catch(() => setNotice("Could not copy"));
  };

  return (
    <Modal
      title="Code snippet"
      onClose={onClose}
      footer={
        <>
          {notice && (
            <span role="status" className={styles.muted}>
              {notice}
            </span>
          )}
          <button type="button" className={btn.button} onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className={`${btn.button} ${btn.primary}`}
            disabled={!code.ok}
            onClick={copy}
          >
            Copy
          </button>
        </>
      }
    >
      <div className={styles.body}>
        <div className={styles.fileRow}>
          <label className={btn.field}>
            Language
            <select
              className={btn.select}
              value={language}
              onChange={(e) => setLanguage(e.target.value as CodegenLanguage)}
            >
              {CODEGEN_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.muted}>
            <input type="checkbox" checked={mask} onChange={(e) => setMask(e.target.checked)} />{" "}
            Mask secrets
          </label>
        </div>
        {code.ok ? (
          <div style={{ height: 320 }} data-testid="code-snippet">
            <CodeEditor label="Generated code" readOnly value={code.text} />
          </div>
        ) : (
          <p role="alert" className={styles.error}>
            {code.message}
          </p>
        )}
      </div>
    </Modal>
  );
}
