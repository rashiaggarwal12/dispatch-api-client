import { useMemo } from "react";
import {
  authSecrets,
  findVariables,
  lookupVariable,
  MASK,
  resolveAuth,
  resolveAuthVariables,
  resolveRequest,
  type Auth,
  type Item,
  type RequestDef,
  type VariableContext,
  type VariableScope,
} from "@dispatch/shared";
import { useEnvStore } from "../store/useEnvStore";
import { useTreeStore } from "../store/useTreeStore";

/** Folders and collection above an item, nearest first. */
export function ancestors(items: Item[], itemId: string | null | undefined): Item[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: Item[] = [];
  const seen = new Set<string>();
  let parentId = itemId ? (byId.get(itemId)?.parentId ?? null) : null;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    out.push(parent);
    parentId = parent.parentId;
  }
  return out;
}

/** The same scopes main uses when sending: active environment, collection, globals. */
export function buildContext(
  items: Item[],
  itemId: string | null | undefined,
  env: { environments: { id: string; name: string; variables: VariableScope["variables"] }[] },
  activeId: string | null,
  globalsId: string | null,
): VariableContext {
  const scopes: VariableScope[] = [];
  const active = env.environments.find((e) => e.id === activeId);
  if (active) scopes.push({ name: active.name, variables: active.variables });
  const collection = ancestors(items, itemId).find((i) => i.kind === "collection");
  if (collection?.variables) {
    scopes.push({ name: collection.name, variables: collection.variables });
  }
  const globals = env.environments.find((e) => e.id === globalsId);
  if (globals) scopes.push({ name: globals.name, variables: globals.variables });
  return { scopes };
}

/** The variable context for a tab's request, kept up to date with the stores. */
export function useVariableContext(itemId: string | null | undefined): VariableContext {
  const items = useTreeStore((s) => s.allItems);
  const environments = useEnvStore((s) => s.environments);
  const activeId = useEnvStore((s) => s.activeId);
  const globalsId = useEnvStore((s) => s.globalsId);
  return useMemo(
    () => buildContext(items, itemId, { environments }, activeId, globalsId),
    [items, itemId, environments, activeId, globalsId],
  );
}

/** Text for a hover tooltip: each variable in `text` with its value (secrets masked). */
export function describeVariables(text: string, ctx: VariableContext): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const { name } of findVariables(text)) {
    if (seen.has(name)) continue;
    seen.add(name);
    const found = lookupVariable(name, ctx);
    if (!found) lines.push(`${name}: not defined`);
    else if (name.startsWith("$")) lines.push(`${name}: generated when sent`);
    else lines.push(`${name} = ${found.secret ? MASK : found.value}  (${found.scope})`);
  }
  return lines.join("\n");
}

/** Names used in a request that no scope defines. */
export function unresolvedIn(def: RequestDef, ctx: VariableContext): string[] {
  return resolveRequest(def, ctx).unresolved;
}

/**
 * A request with variables resolved, plus its resolved inherited auth and the secret values used,
 * for code snippets.
 */
export function resolveForSnippet(
  def: RequestDef,
  ctx: VariableContext,
  parents: Item[],
): { request: RequestDef; parentAuths: (Auth | undefined)[]; secrets: string[] } {
  const resolved = resolveRequest(def, ctx);
  const secrets = new Set(resolved.secrets);
  const parentAuths = parents.map((p) => {
    const r = resolveAuthVariables(p.auth, ctx);
    r.secrets.forEach((s) => secrets.add(s));
    return r.auth;
  });
  // Auth credentials count as secrets too, even when typed in directly.
  for (const s of authSecrets(resolveAuth(resolved.request.auth, parentAuths))) {
    if (s !== "") secrets.add(s);
  }
  return { request: resolved.request, parentAuths, secrets: [...secrets] };
}
