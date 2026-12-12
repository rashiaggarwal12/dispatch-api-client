import { useState } from "react";
import type { Item } from "@dispatch/shared";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { useAuthStore } from "../../store/useAuthStore";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";

function useSubmit(): {
  busy: boolean;
  error: string | null;
  run: (fn: () => Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Footer({
  form,
  label,
  busy,
  onCancel,
}: {
  form: string;
  label: string;
  busy: boolean;
  onCancel: () => void;
}): JSX.Element {
  return (
    <>
      <button type="button" className={btn.button} onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" form={form} className={`${btn.button} ${btn.primary}`} disabled={busy}>
        {label}
      </button>
    </>
  );
}

export function NewWorkspaceDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [name, setName] = useState("");
  const { busy, error, run } = useSubmit();
  return (
    <Modal
      title="New workspace"
      onClose={onClose}
      footer={<Footer form="new-ws" label="Create" busy={busy} onCancel={onClose} />}
    >
      <form
        id="new-ws"
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!name.trim()) throw new Error("Give the workspace a name.");
            useAuthStore.getState().apply(await window.api.workspaces.create(name.trim()));
            onClose();
          });
        }}
      >
        <label className={btn.field}>
          Name
          <input
            className={btn.input}
            autoFocus
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>
          Collections and environments in a workspace sync to everyone in it. Use “Move to
          workspace” on a Personal collection to share it.
        </p>
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}

export function JoinWorkspaceDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [link, setLink] = useState("");
  const { busy, error, run } = useSubmit();
  return (
    <Modal
      title="Join a workspace"
      onClose={onClose}
      footer={<Footer form="join-ws" label="Join" busy={busy} onCancel={onClose} />}
    >
      <form
        id="join-ws"
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const result = await window.api.workspaces.acceptInvite(link);
            if (!result.ok) throw new Error(result.message);
            await useAuthStore.getState().load();
            onClose();
          });
        }}
      >
        <label className={btn.field}>
          Invite link
          <input
            className={btn.input}
            autoFocus
            placeholder="dispatch://invite/…"
            maxLength={2000}
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
        </label>
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}

export function MoveToWorkspaceDialog({
  item,
  onClose,
}: {
  item: Item;
  onClose: () => void;
}): JSX.Element {
  const workspaces = useAuthStore((s) => s.cloud.workspaces.filter((w) => w.role !== "viewer"));
  const [target, setTarget] = useState(workspaces[0]?.id ?? "");
  const { busy, error, run } = useSubmit();
  return (
    <Modal
      title={`Move “${item.name}” to a workspace`}
      onClose={onClose}
      footer={<Footer form="move-ws" label="Move" busy={busy || !target} onCancel={onClose} />}
    >
      <form
        id="move-ws"
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await window.api.workspaces.moveCollection({
              collectionId: item.id,
              workspaceId: target,
            });
            await useTreeStore.getState().load();
            onClose();
          });
        }}
      >
        {workspaces.length === 0 ? (
          <p style={{ margin: 0 }}>
            You need a workspace where you're an editor or owner. Create one from the workspace
            menu.
          </p>
        ) : (
          <label className={btn.field}>
            Workspace
            <select
              className={btn.select}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>
          The collection and everything in it leave Personal and sync to the workspace. Secret
          environment values never leave this device.
        </p>
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
