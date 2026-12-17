import { MASK, newId, type CaptureOutcome, type CaptureResult } from "@dispatch/shared";
import type { LocalStore } from "../store";

export type CaptureEdit = {
  /** Throws when the user may not edit environments in this workspace. */
  guard?: (workspaceId: string | null) => void;
  /** Called after an environment in a workspace changed, so sync pushes it. */
  notify?: (workspaceId: string) => void;
};

export type AppliedCaptures = {
  results: CaptureResult[];
  /** Values written to secret variables, to mask in history and logs. */
  secrets: string[];
};

const SHOWN_LENGTH = 200;
const shorten = (s: string): string =>
  s.length > SHOWN_LENGTH ? `${s.slice(0, SHOWN_LENGTH)}…` : s;

/**
 * Write captured values to the active environment, or to Globals when none is active. An
 * existing variable keeps its secret flag and is enabled; a new one is created as the capture
 * says. The environment is saved once, and only when a value changed.
 */
export function applyCaptures(
  store: LocalStore,
  outcomes: readonly CaptureOutcome[],
  edit: CaptureEdit = {},
): AppliedCaptures {
  if (outcomes.length === 0) return { results: [], secrets: [] };
  const activeId = store.environments.getActiveId();
  const env =
    (activeId ? store.environments.get(activeId) : undefined) ?? store.environments.globals();
  const variables = env.variables.map((v) => ({ ...v }));
  const secrets: string[] = [];
  const saved: { outcome: CaptureOutcome & { ok: true }; secret: boolean }[] = [];
  let changed = false;

  for (const o of outcomes) {
    if (!o.ok) continue;
    let row =
      variables.find((v) => v.key === o.variable && v.enabled) ??
      variables.find((v) => v.key === o.variable);
    if (!row) {
      row = { id: newId(), key: o.variable, value: o.value, enabled: true, secret: o.secret };
      variables.push(row);
      changed = true;
    } else if (row.value !== o.value || !row.enabled) {
      row.value = o.value;
      row.enabled = true;
      changed = true;
    }
    if (row.secret) secrets.push(o.value);
    saved.push({ outcome: o, secret: row.secret });
  }

  let saveError: string | null = null;
  if (changed) {
    try {
      edit.guard?.(env.workspaceId);
      store.environments.save({ ...env, variables });
      if (env.workspaceId !== null) edit.notify?.(env.workspaceId);
    } catch (err) {
      saveError = err instanceof Error ? err.message : String(err);
    }
  }

  const where = `"${env.name}"`;
  const results = outcomes.map((o): CaptureResult => {
    if (!o.ok) return { id: o.id, variable: o.variable, saved: false, message: o.message };
    const s = saved.find((x) => x.outcome.id === o.id);
    const shown = s?.secret ? MASK : shorten(o.value);
    if (saveError !== null) {
      return {
        id: o.id,
        variable: o.variable,
        saved: false,
        message: `{{${o.variable}}} wasn't saved: ${saveError}`,
      };
    }
    return {
      id: o.id,
      variable: o.variable,
      saved: true,
      value: shown,
      message: `Saved {{${o.variable}}} in ${where}`,
    };
  });
  return { results, secrets };
}
