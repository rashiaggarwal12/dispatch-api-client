import {
  authSecrets,
  resolveAuth,
  resolveAuthVariables,
  resolveRequest,
  runAssertions,
  runCaptures,
  type Auth,
  type ExecutionResult,
  type RequestDef,
  type VariableContext,
  type VariableScope,
} from "@dispatch/shared";
import { loadSettings } from "../settings";
import type { LocalStore } from "../store";
import { applyCaptures, type CaptureEdit } from "./captures";
import type { HttpEngine } from "./engine";
import { maskForHistory } from "./record";

/** Variable scopes for a request, highest precedence first: environment, collection, globals. */
export function variableContext(store: LocalStore, itemId?: string | null): VariableContext {
  const scopes: VariableScope[] = [];
  const activeId = store.environments.getActiveId();
  const active = activeId ? store.environments.get(activeId) : undefined;
  if (active) scopes.push({ name: active.name, variables: active.variables });
  const collection = itemId ? store.items.collectionOf(itemId) : undefined;
  if (collection?.variables) {
    scopes.push({ name: collection.name, variables: collection.variables });
  }
  const globals = store.environments.globals();
  scopes.push({ name: globals.name, variables: globals.variables });
  return { scopes };
}

export type PreparedSend = {
  request: RequestDef;
  parentAuths: (Auth | undefined)[];
  unresolved: string[];
  /** Every value to mask: secret variables that were used and auth credentials. */
  secrets: string[];
};

/** Resolve variables in a request and in the auth it inherits. */
export function prepareSend(
  store: LocalStore,
  def: RequestDef,
  itemId?: string | null,
): PreparedSend {
  const ctx = variableContext(store, itemId);
  const resolved = resolveRequest(def, ctx);
  const unresolved = new Set(resolved.unresolved);
  const secrets = new Set(resolved.secrets);
  const parentAuths = (itemId ? store.items.parentAuths(itemId) : []).map((auth) => {
    const r = resolveAuthVariables(auth, ctx);
    r.unresolved.forEach((n) => unresolved.add(n));
    r.secrets.forEach((s) => secrets.add(s));
    return r.auth;
  });
  for (const s of authSecrets(resolveAuth(resolved.request.auth, parentAuths))) {
    if (s !== "") secrets.add(s);
  }
  return {
    request: resolved.request,
    parentAuths,
    unresolved: [...unresolved],
    secrets: [...secrets],
  };
}

export type SendDeps = {
  engine: HttpEngine;
  store: LocalStore;
  /** Told about secret values before the request runs, so logs can mask them. */
  onSecrets?: (values: string[]) => void;
  logger?: { warn: (...args: unknown[]) => void };
  /** Permission check and sync notice for environments changed by captures. */
  captureEdit?: CaptureEdit;
};

/** Resolve, send, check assertions, save captured values and record a masked history entry. */
export async function sendRequest(
  deps: SendDeps,
  input: { executionId: string; request: RequestDef; itemId?: string | null | undefined },
): Promise<ExecutionResult> {
  const prepared = prepareSend(deps.store, input.request, input.itemId);
  deps.onSecrets?.(prepared.secrets);
  const raw = await deps.engine.execute(input.executionId, prepared.request, {
    parentAuths: prepared.parentAuths,
  });
  const result: ExecutionResult = { ...raw, unresolvedVariables: prepared.unresolved };
  if (result.response) {
    const res = result.response;
    const subject = {
      status: res.status,
      headers: res.headers,
      bodyText: Buffer.from(res.bodyBase64, "base64").toString("utf8"),
      timeMs: result.timing?.total ?? 0,
      sizeBytes: res.sizeBytes.body,
    };
    result.assertions = runAssertions(prepared.request.assertions, subject);
    if (!result.cancelled && prepared.request.captures.some((c) => c.enabled)) {
      const applied = applyCaptures(
        deps.store,
        runCaptures(prepared.request.captures, subject),
        deps.captureEdit,
      );
      result.captures = applied.results;
      if (applied.secrets.length > 0) {
        prepared.secrets.push(...applied.secrets);
        deps.onSecrets?.(applied.secrets);
      }
    }
  }
  if (!result.cancelled) {
    try {
      const masked = maskForHistory(
        prepared.request,
        result,
        prepared.parentAuths,
        prepared.secrets,
      );
      deps.store.history.add(masked.request, masked.result, loadSettings(deps.store).historyLimit);
    } catch (err) {
      // A failed history write must not hide the response from the user.
      deps.logger?.warn("history: could not save entry", (err as Error).name);
    }
  }
  return result;
}
