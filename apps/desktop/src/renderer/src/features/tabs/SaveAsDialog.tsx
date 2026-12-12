import { useState } from "react";
import { Modal } from "../../components/Modal";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";

const NEW = "__new__";

type Props = {
  initialName: string;
  onCancel: () => void;
  /** Save into the collection; the caller does the actual save. */
  onSave: (name: string, collectionId: string) => Promise<void>;
};

export function SaveAsDialog({ initialName, onCancel, onSave }: Props): JSX.Element {
  const collections = useTreeStore((s) => s.items.filter((i) => i.kind === "collection"));
  const createCollection = useTreeStore((s) => s.createCollection);
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(collections[0]?.id ?? NEW);
  const [newName, setNewName] = useState(collections.length === 0 ? "My requests" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (name.trim() === "") return setError("Give the request a name.");
    if (target === NEW && newName.trim() === "") return setError("Name the new collection.");
    setBusy(true);
    setError(null);
    try {
      const collectionId = target === NEW ? (await createCollection(newName.trim())).id : target;
      await onSave(name.trim(), collectionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Save request"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={btn.button} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            form="save-as-form"
            className={`${btn.button} ${btn.primary}`}
            disabled={busy}
          >
            Save
          </button>
        </>
      }
    >
      <form
        id="save-as-form"
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className={btn.field}>
          Name
          <input
            className={btn.input}
            value={name}
            maxLength={200}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className={btn.field}>
          Collection
          <select className={btn.select} value={target} onChange={(e) => setTarget(e.target.value)}>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={NEW}>New collection…</option>
          </select>
        </label>
        {target === NEW && (
          <label className={btn.field}>
            New collection name
            <input
              className={btn.input}
              value={newName}
              maxLength={200}
              onChange={(e) => setNewName(e.target.value)}
            />
          </label>
        )}
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
