import { useState } from "react";
import { newId, VARIABLE_NAME, type EnvVariable, type Environment } from "@dispatch/shared";
import { KeyValueTable } from "../../components/KeyValueTable";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { useEnvStore } from "../../store/useEnvStore";
import btn from "../../components/Button.module.css";
import kv from "../../components/KeyValueTable.module.css";
import styles from "./Sidebar.module.css";

function SecretValue({
  row,
  update,
}: {
  row: EnvVariable;
  update: (patch: Partial<EnvVariable>) => void;
}): JSX.Element {
  const [shown, setShown] = useState(false);
  if (!row.secret) {
    return (
      <input
        className={kv.input}
        aria-label={`Value of ${row.key || "variable"}`}
        placeholder="Value"
        spellCheck={false}
        value={row.value}
        onChange={(e) => update({ value: e.target.value })}
      />
    );
  }
  return (
    <span className={styles.secretCell}>
      <input
        className={kv.input}
        type={shown ? "text" : "password"}
        aria-label={`Secret value of ${row.key || "variable"}`}
        placeholder="Secret value"
        autoComplete="off"
        value={row.value}
        onChange={(e) => update({ value: e.target.value })}
      />
      <button
        type="button"
        className={styles.reveal}
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </span>
  );
}

function EnvironmentEditor({
  env,
  isGlobals,
  onClose,
}: {
  env: Environment;
  isGlobals: boolean;
  onClose: () => void;
}): JSX.Element {
  const { save, remove } = useEnvStore.getState();
  const persistent = useEnvStore((s) => s.secretsPersistent);
  const [name, setName] = useState(env.name);
  const [variables, setVariables] = useState<EnvVariable[]>(env.variables);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const badNames = variables
    .filter((v) => v.key !== "" && !VARIABLE_NAME.test(v.key))
    .map((v) => v.key);

  const submit = async (): Promise<void> => {
    if (name.trim() === "") return setError("Give the environment a name.");
    if (badNames.length > 0) {
      return setError(
        `Variable names start with a letter or _ and use letters, digits, _ . or -: ${badNames.join(", ")}`,
      );
    }
    setBusy(true);
    try {
      await save({
        ...env,
        name: isGlobals ? env.name : name.trim(),
        variables: variables.filter((v) => v.key.trim() !== ""),
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isGlobals ? "Globals" : `Environment: ${env.name}`}
      onClose={onClose}
      footer={
        <>
          {!isGlobals &&
            (confirmDelete ? (
              <button
                type="button"
                className={`${btn.button} ${btn.danger}`}
                onClick={() => {
                  void remove(env.id)
                    .then(onClose)
                    .catch((err: unknown) => setError(errorMessage(err)));
                }}
              >
                Really delete
              </button>
            ) : (
              <button
                type="button"
                className={`${btn.button} ${btn.danger}`}
                onClick={() => setConfirmDelete(true)}
              >
                Delete…
              </button>
            ))}
          <span className={styles.spacer} />
          <button type="button" className={btn.button} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`${btn.button} ${btn.primary}`}
            disabled={busy}
            onClick={() => void submit()}
          >
            Save
          </button>
        </>
      }
    >
      <div className={styles.settings}>
        {!isGlobals && (
          <label className={btn.field}>
            Name
            <input
              className={btn.input}
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        <p className={styles.hint}>
          {isGlobals
            ? "Globals apply to every request. Collection variables and the active environment override them."
            : "When active, these override collection variables and Globals."}{" "}
          Secret values are encrypted on this device, masked in history and logs, and never synced.
        </p>
        {!persistent && (
          <p role="alert" className={styles.warning}>
            This system can&apos;t encrypt secrets, so secret values are kept only until Dispatch
            closes.
          </p>
        )}
        <KeyValueTable<EnvVariable>
          label="Variables"
          rows={variables}
          onChange={setVariables}
          keyPlaceholder="name"
          makeRow={() => ({ id: newId(), key: "", value: "", enabled: true, secret: false })}
          renderExtra={(row, update) => (
            <label className={styles.secretToggle}>
              <input
                type="checkbox"
                checked={row.secret}
                aria-label={`${row.key || "Variable"} is secret`}
                onChange={(e) => update({ secret: e.target.checked })}
              />
              Secret
            </label>
          )}
          renderValue={(row, update) => <SecretValue row={row} update={update} />}
        />
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** The Environments section of the sidebar. */
export function EnvironmentsPanel(): JSX.Element {
  const environments = useEnvStore((s) => s.environments);
  const globalsId = useEnvStore((s) => s.globalsId);
  const activeId = useEnvStore((s) => s.activeId);
  const loadError = useEnvStore((s) => s.error);
  const { create, setActive } = useEnvStore.getState();
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const editingEnv = environments.find((e) => e.id === editing);

  return (
    <div className={styles.history}>
      <div className={styles.historyTools}>
        {creating ? (
          <form
            className={styles.inlineForm}
            onSubmit={(e) => {
              e.preventDefault();
              const name = newName.trim();
              if (!name) return;
              setCreating(false);
              setNewName("");
              create(name)
                .then((env) => setEditing(env.id))
                .catch((err: unknown) => setError(errorMessage(err)));
            }}
          >
            <input
              className={styles.search}
              aria-label="New environment name"
              placeholder="Environment name"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setCreating(false)}
            />
            <button type="submit" className={`${btn.button} ${btn.small} ${btn.primary}`}>
              Create
            </button>
          </form>
        ) : (
          <button
            type="button"
            className={`${btn.button} ${btn.small}`}
            onClick={() => setCreating(true)}
          >
            New environment
          </button>
        )}
      </div>
      {(loadError ?? error) && (
        <div role="alert" className={styles.error}>
          {loadError ?? error}
        </div>
      )}
      <ul className={styles.list} aria-label="Environments">
        {environments.map((env) => {
          const isGlobals = env.id === globalsId;
          const active = env.id === activeId;
          return (
            <li
              key={env.id}
              className={styles.rowWrap}
              style={{ paddingLeft: 8, paddingRight: 4 }}
              data-active={active}
            >
              <button
                type="button"
                className={styles.row}
                onClick={() => setEditing(env.id)}
                aria-label={`Edit ${env.name}`}
              >
                <span className={styles.name}>{env.name}</span>
                <span className={styles.status}>
                  {env.variables.length} var{env.variables.length === 1 ? "" : "s"}
                </span>
              </button>
              {!isGlobals && (
                <button
                  type="button"
                  className={`${btn.button} ${btn.small} ${active ? btn.primary : ""}`}
                  aria-pressed={active}
                  onClick={() => void setActive(active ? null : env.id)}
                >
                  {active ? "Active" : "Use"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {environments.length <= 1 && (
        <p className={styles.empty}>
          Create an environment (for example Dev or Production) to switch base URLs and tokens.
        </p>
      )}
      {editingEnv && (
        <EnvironmentEditor
          key={editingEnv.id}
          env={editingEnv}
          isGlobals={editingEnv.id === globalsId}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
