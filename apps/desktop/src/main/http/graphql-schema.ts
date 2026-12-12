import { getIntrospectionQuery } from "graphql";
import type { RequestDef } from "@dispatch/shared";
import type { GraphqlSchemaResult } from "../../common/schemas";
import type { LocalStore } from "../store";
import type { HttpEngine } from "./engine";
import { prepareSend } from "./send";

const CACHE_PREFIX = "graphql-schema:";

type CachedSchema = { fetchedAt: string; introspection: unknown };

/** The schema fetched earlier for this URL (as typed, variables unresolved), if any. */
export function cachedSchema(store: LocalStore, url: string): GraphqlSchemaResult | null {
  const hit = store.kv.get<CachedSchema>(CACHE_PREFIX + url);
  return hit ? { ok: true, fetchedAt: hit.fetchedAt, introspection: hit.introspection } : null;
}

/**
 * Send the standard introspection query to the request's URL, with its headers and auth, and
 * cache the result per URL. Not recorded in history.
 */
export async function fetchSchema(
  deps: { engine: HttpEngine; store: LocalStore; onSecrets?: (values: string[]) => void },
  input: { executionId: string; request: RequestDef; itemId?: string | null | undefined },
): Promise<GraphqlSchemaResult> {
  const def: RequestDef = {
    ...input.request,
    method: "POST",
    params: input.request.params,
    body: { type: "graphql", query: getIntrospectionQuery(), variables: "" },
    assertions: [],
  };
  const prepared = prepareSend(deps.store, def, input.itemId);
  deps.onSecrets?.(prepared.secrets);
  const result = await deps.engine.execute(input.executionId, prepared.request, {
    parentAuths: prepared.parentAuths,
  });
  if (result.cancelled) return { ok: false, message: "Cancelled." };
  if (!result.response) {
    return { ok: false, message: result.error?.message ?? "The request failed." };
  }
  const { status, bodyBase64 } = result.response;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bodyBase64, "base64").toString("utf8"));
  } catch {
    return { ok: false, message: `The server answered ${status} without JSON.` };
  }
  const data = (json as { data?: { __schema?: unknown } } | null)?.data;
  if (!data?.__schema) {
    const errors = (json as { errors?: { message?: unknown }[] } | null)?.errors;
    const first = Array.isArray(errors) ? errors[0]?.message : undefined;
    return {
      ok: false,
      message:
        typeof first === "string"
          ? `Introspection failed: ${first}`
          : `The server answered ${status} without a schema. Is introspection turned off?`,
    };
  }
  const cached: CachedSchema = { fetchedAt: new Date().toISOString(), introspection: data };
  deps.store.kv.set(CACHE_PREFIX + input.request.url, cached);
  return { ok: true, ...cached };
}
