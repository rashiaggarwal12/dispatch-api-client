import { useState } from "react";
import type { Auth, Item, KeyValue } from "@dispatch/shared";
import { KeyValueTable } from "../../components/KeyValueTable";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import btn from "../../components/Button.module.css";
import { AuthFields } from "../request/AuthEditor";
import styles from "./Sidebar.module.css";

type Props = {
  item: Item;
  onClose: () => void;
  onSave: (item: Item) => Promise<void>;
};

/** Auth for a collection or folder, and a collection's variables. */
export function ItemSettingsDialog({ item, onClose, onSave }: Props): JSX.Element {
  const isCollection = item.kind === "collection";
  const [auth, setAuth] = useState<Auth>(
    item.auth ?? (isCollection ? { type: "none" } : { type: "inherit" }),
  );
  const [variables, setVariables] = useState<KeyValue[]>(item.variables ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave({
        ...item,
        auth,
        ...(isCollection ? { variables: variables.filter((v) => v.key.trim() !== "") } : {}),
      });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${item.name}: ${isCollection ? "auth and variables" : "folder auth"}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn.button} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`${btn.button} ${btn.primary}`}
            disabled={busy}
            onClick={() => void save()}
          >
            Save
          </button>
        </>
      }
    >
      <div className={styles.settings}>
        <h3 className={styles.settingsHead}>Auth</h3>
        <AuthFields auth={auth} onChange={setAuth} level={isCollection ? "collection" : "folder"} />
        {isCollection && (
          <>
            <h3 className={styles.settingsHead}>Collection variables</h3>
            <p className={styles.hint}>
              Used as <code>{"{{name}}"}</code> in this collection&apos;s requests. The active
              environment overrides them; they override Globals. Collection variables are not
              secret; keep tokens in an environment as secret variables.
            </p>
            <KeyValueTable
              label="Collection variables"
              rows={variables}
              onChange={setVariables}
              keyPlaceholder="name"
            />
          </>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
