import { useCallback, useEffect, useState } from "react";
import type { InviteInfo, Role, WorkspaceOverview } from "../../../../common/cloud";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { useAuthStore } from "../../store/useAuthStore";
import btn from "../../components/Button.module.css";
import styles from "./Workspaces.module.css";

type Props = { workspaceId: string; onClose: () => void };

const ROLES: Role[] = ["owner", "editor", "viewer"];

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

/** Members, roles, invite links and the activity feed of one workspace. */
export function WorkspacePanel({ workspaceId, onClose }: Props): JSX.Element {
  const me = useAuthStore((s) => s.cloud.user);
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      const o = await window.api.workspaces.overview(workspaceId);
      setOverview(o);
      setName(o.name);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  const isOwner = overview?.myRole === "owner";
  const apply = useAuthStore.getState().apply;

  return (
    <Modal
      title={overview ? overview.name : "Workspace"}
      onClose={onClose}
      footer={
        <button type="button" className={btn.button} onClick={onClose}>
          Close
        </button>
      }
    >
      <div className={styles.panel}>
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
        {!overview && !error && <div className={styles.muted}>Loading…</div>}
        {overview && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className={styles.muted}>
              {overview.stats.collections} collections · {overview.stats.requests} requests ·{" "}
              {overview.stats.environments} environments · {overview.stats.members} members · you
              are {overview.myRole}
            </div>

            {isOwner && (
              <form
                className={styles.row}
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    apply(await window.api.workspaces.rename(workspaceId, name));
                    await load();
                  });
                }}
              >
                <label className={`${btn.field} ${styles.grow}`}>
                  Name
                  <input
                    className={btn.input}
                    value={name}
                    maxLength={100}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  className={btn.button}
                  disabled={busy || name.trim() === overview.name}
                >
                  Rename
                </button>
              </form>
            )}

            <section className={styles.section} aria-labelledby="ws-members">
              <h3 id="ws-members" className={styles.sectionTitle}>
                Members
              </h3>
              <table className={styles.members}>
                <tbody>
                  {overview.members.map((m) => {
                    const self = m.user.id === me?.id;
                    return (
                      <tr key={m.user.id}>
                        <td>
                          {m.user.displayName}
                          {self && " (you)"}
                          <div className={styles.muted}>{m.user.email}</div>
                        </td>
                        <td style={{ width: 130 }}>
                          {isOwner && !self ? (
                            <select
                              className={btn.select}
                              style={{ height: 28 }}
                              aria-label={`Role of ${m.user.displayName}`}
                              value={m.role}
                              disabled={busy}
                              onChange={(e) =>
                                void run(async () => {
                                  await window.api.workspaces.setRole({
                                    workspaceId,
                                    userId: m.user.id,
                                    role: e.target.value as Role,
                                  });
                                  await load();
                                })
                              }
                            >
                              {ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          ) : (
                            m.role
                          )}
                        </td>
                        <td style={{ width: 90, textAlign: "right" }}>
                          {(isOwner || self) && (
                            <button
                              type="button"
                              className={`${btn.button} ${btn.small} ${btn.danger}`}
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  apply(
                                    await window.api.workspaces.removeMember({
                                      workspaceId,
                                      userId: m.user.id,
                                    }),
                                  );
                                  if (self) onClose();
                                  else await load();
                                })
                              }
                            >
                              {self ? "Leave" : "Remove"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            {isOwner && (
              <section className={styles.section} aria-labelledby="ws-invite">
                <h3 id="ws-invite" className={styles.sectionTitle}>
                  Invite someone
                </h3>
                <form
                  className={styles.row}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      setCopied(false);
                      setInvite(
                        await window.api.workspaces.invite({
                          workspaceId,
                          email: inviteEmail,
                          role: inviteRole,
                        }),
                      );
                    });
                  }}
                >
                  <label className={`${btn.field} ${styles.grow}`}>
                    Email
                    <input
                      className={btn.input}
                      type="email"
                      value={inviteEmail}
                      maxLength={320}
                      onChange={(e) => setInviteEmail(e.target.value)}
                    />
                  </label>
                  <label className={btn.field}>
                    Role
                    <select
                      className={btn.select}
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}
                    >
                      <option value="editor">editor</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </label>
                  <button type="submit" className={btn.button} disabled={busy || !inviteEmail}>
                    Create invite link
                  </button>
                </form>
                {invite && (
                  <>
                    <div className={styles.link}>
                      <code aria-label="Invite link">{invite.inviteUrl}</code>
                      <button
                        type="button"
                        className={`${btn.button} ${btn.small}`}
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(invite.inviteUrl)
                            .then(() => setCopied(true))
                            .catch(() => setError("Couldn't copy. Select the link and copy it."))
                        }
                      >
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className={styles.muted}>
                      Send this to {invite.email}. Only that account can use it, once, until{" "}
                      {when(invite.expiresAt)}.
                    </div>
                  </>
                )}
              </section>
            )}

            <section className={styles.section} aria-labelledby="ws-activity">
              <h3 id="ws-activity" className={styles.sectionTitle}>
                Activity
              </h3>
              {overview.activity.length === 0 ? (
                <div className={styles.muted}>Nothing synced yet.</div>
              ) : (
                <ul className={styles.activity}>
                  {overview.activity.map((a) => (
                    <li key={a.id}>
                      <span>{a.summary}</span>
                      <span className={styles.muted}>{when(a.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {isOwner && (
              <section className={styles.section}>
                <button
                  type="button"
                  className={`${btn.button} ${btn.danger}`}
                  style={{ alignSelf: "flex-start" }}
                  disabled={busy}
                  onClick={() => {
                    if (!confirmDelete) {
                      setConfirmDelete(true);
                      return;
                    }
                    void run(async () => {
                      apply(await window.api.workspaces.delete(workspaceId));
                      onClose();
                    });
                  }}
                >
                  {confirmDelete ? "Click again to delete it for everyone" : "Delete workspace…"}
                </button>
              </section>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
