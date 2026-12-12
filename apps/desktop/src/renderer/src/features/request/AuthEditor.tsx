import { useState } from "react";
import type { Auth } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { useTabsStore } from "../../store/useTabsStore";
import btn from "../../components/Button.module.css";
import styles from "./AuthEditor.module.css";

const TYPES: { id: Auth["type"]; label: string }[] = [
  { id: "none", label: "No auth" },
  { id: "inherit", label: "Inherit from parent" },
  { id: "bearer", label: "Bearer token" },
  { id: "basic", label: "Basic auth" },
  { id: "apikey", label: "API key" },
];

function emptyAuth(type: Auth["type"]): Auth {
  switch (type) {
    case "bearer":
      return { type, token: "" };
    case "basic":
      return { type, username: "", password: "" };
    case "apikey":
      return { type, key: "", value: "", in: "header" };
    default:
      return { type };
  }
}

function Secret({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}): JSX.Element {
  const [shown, setShown] = useState(false);
  return (
    <label className={btn.field}>
      {label}
      <span className={styles.secret}>
        <input
          className={btn.input}
          aria-label={label}
          type={shown ? "text" : "password"}
          value={value}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className={`${btn.button} ${btn.small}`}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </span>
    </label>
  );
}

type FieldsProps = {
  auth: Auth;
  onChange: (auth: Auth) => void;
  /** Where the inherited auth comes from, for the explanation. */
  level?: "request" | "folder" | "collection";
};

/** Auth type picker and fields, shared by requests, folders and collections. */
export function AuthFields({
  auth,
  onChange: setAuth,
  level = "request",
}: FieldsProps): JSX.Element {
  return (
    <div className={styles.auth}>
      <label className={btn.field}>
        Type
        <select
          className={btn.select}
          value={auth.type}
          onChange={(e) => setAuth(emptyAuth(e.target.value as Auth["type"]))}
        >
          {TYPES.filter((t) => level !== "collection" || t.id !== "inherit").map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>

      {auth.type === "none" && <p className={styles.note}>No auth is sent with this request.</p>}
      {auth.type === "inherit" && (
        <p className={styles.note}>
          {level === "request"
            ? "Uses the auth of the nearest folder or collection that sets one. If none does, no auth is sent."
            : "Requests that inherit auth use the auth of the parent folder or collection."}
        </p>
      )}
      {auth.type === "bearer" && (
        <Secret
          label="Token"
          value={auth.token}
          onChange={(token) => setAuth({ ...auth, token })}
        />
      )}
      {auth.type === "basic" && (
        <>
          <label className={btn.field}>
            Username
            <input
              className={btn.input}
              value={auth.username}
              autoComplete="off"
              onChange={(e) => setAuth({ ...auth, username: e.target.value })}
            />
          </label>
          <Secret
            label="Password"
            value={auth.password}
            onChange={(password) => setAuth({ ...auth, password })}
          />
        </>
      )}
      {auth.type === "apikey" && (
        <>
          <label className={btn.field}>
            Key
            <input
              className={btn.input}
              value={auth.key}
              placeholder="X-Api-Key"
              onChange={(e) => setAuth({ ...auth, key: e.target.value })}
            />
          </label>
          <Secret
            label="Value"
            value={auth.value}
            onChange={(value) => setAuth({ ...auth, value })}
          />
          <label className={btn.field}>
            Add to
            <select
              className={btn.select}
              value={auth.in}
              onChange={(e) => setAuth({ ...auth, in: e.target.value as "header" | "query" })}
            >
              <option value="header">Header</option>
              <option value="query">Query params</option>
            </select>
          </label>
        </>
      )}
      {level === "request" && auth.type !== "none" && auth.type !== "inherit" && (
        <p className={styles.note}>
          A header with the same name in the Headers tab takes priority.
        </p>
      )}
    </div>
  );
}

export function AuthEditor({ tab }: { tab: Tab }): JSX.Element {
  const { updateDraft } = useTabsStore.getState();
  return (
    <AuthFields
      auth={tab.draft.auth}
      onChange={(next) =>
        updateDraft(tab.id, (d) => {
          d.auth = next;
        })
      }
    />
  );
}
