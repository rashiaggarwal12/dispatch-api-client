import type { Assertion, Auth, Capture, KeyValue, RequestBody, RequestDef } from "./schemas.js";

/** Names a user variable may have. Dynamic variables start with `$`. */
export const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const TOKEN = /\{\{(\$?[A-Za-z_][A-Za-z0-9_.-]*)\}\}/g;

export const DYNAMIC_VARIABLES = [
  "$uuid",
  "$timestamp",
  "$isoTimestamp",
  "$randomInt",
  "$randomEmail",
] as const;

export type ScopeVariable = Pick<KeyValue, "key" | "value" | "enabled"> & { secret?: boolean };

/** A set of variables, e.g. the active environment. */
export type VariableScope = { name: string; variables: ScopeVariable[] };

export type VariableContext = {
  /** Highest precedence first: active environment, collection variables, globals. */
  scopes: VariableScope[];
  /** Injected for tests; defaults to the real clock and Math.random. */
  now?: () => Date;
  random?: () => number;
  uuid?: () => string;
};

export type VariableLookup = { value: string; secret: boolean; scope: string };

/** Find where `{{name}}` tokens appear in a string (for highlighting). */
export function findVariables(text: string): { name: string; start: number; end: number }[] {
  const out: { name: string; start: number; end: number }[] = [];
  for (const m of text.matchAll(TOKEN)) {
    out.push({ name: m[1] as string, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function dynamicValue(name: string, ctx: VariableContext): string | undefined {
  const now = ctx.now ?? (() => new Date());
  const random = ctx.random ?? Math.random;
  switch (name) {
    case "$uuid":
      return (ctx.uuid ?? (() => globalThis.crypto.randomUUID()))();
    case "$timestamp":
      return String(Math.floor(now().getTime() / 1000));
    case "$isoTimestamp":
      return now().toISOString();
    case "$randomInt":
      return String(Math.floor(random() * 1001));
    case "$randomEmail":
      return `user${Math.floor(random() * 1_000_000)}@example.com`;
    default:
      return undefined;
  }
}

/** Look a name up through the scopes. Disabled variables are ignored. */
export function lookupVariable(name: string, ctx: VariableContext): VariableLookup | undefined {
  if (name.startsWith("$")) {
    const value = dynamicValue(name, ctx);
    return value === undefined ? undefined : { value, secret: false, scope: "dynamic" };
  }
  for (const scope of ctx.scopes) {
    // The last enabled definition in a scope wins, like a later line overriding an earlier one.
    for (let i = scope.variables.length - 1; i >= 0; i--) {
      const v = scope.variables[i] as ScopeVariable;
      if (v.enabled && v.key === name) {
        return { value: v.value, secret: v.secret === true, scope: scope.name };
      }
    }
  }
  return undefined;
}

type Tracker = { unresolved: Set<string>; secrets: Set<string> };

/**
 * Replace `{{name}}` tokens in one string. Values are inserted as they are: a value that itself
 * contains `{{x}}` is not resolved again.
 */
export function resolveString(text: string, ctx: VariableContext, track?: Tracker): string {
  if (!text.includes("{{")) return text;
  return text.replace(TOKEN, (whole, name: string) => {
    const found = lookupVariable(name, ctx);
    if (!found) {
      track?.unresolved.add(name);
      return whole;
    }
    if (found.secret && found.value !== "") track?.secrets.add(found.value);
    return found.value;
  });
}

export type ResolvedRequest = {
  request: RequestDef;
  /** Names that had no value, in first-seen order. */
  unresolved: string[];
  /** Values of secret variables that were inserted (to mask in history and logs). */
  secrets: string[];
};

/**
 * Resolve variables everywhere in a request: URL, params, headers, body, auth, assertions and
 * capture paths.
 */
export function resolveRequest(def: RequestDef, ctx: VariableContext): ResolvedRequest {
  const track: Tracker = { unresolved: new Set(), secrets: new Set() };
  const r = (s: string): string => resolveString(s, ctx, track);
  const kv = <T extends KeyValue>(rows: T[]): T[] =>
    rows.map((row) => (row.enabled ? { ...row, key: r(row.key), value: r(row.value) } : row));

  let body: RequestBody;
  switch (def.body.type) {
    case "json":
    case "text":
      body = { ...def.body, text: r(def.body.text) };
      break;
    case "form-urlencoded":
      body = { ...def.body, fields: kv(def.body.fields) };
      break;
    case "multipart":
      body = {
        ...def.body,
        fields: def.body.fields.map((f) =>
          f.enabled ? { ...f, key: r(f.key), value: f.kind === "text" ? r(f.value) : f.value } : f,
        ),
      };
      break;
    case "graphql":
      body = {
        ...def.body,
        query: r(def.body.query),
        variables: r(def.body.variables),
        ...(def.body.operationName !== undefined
          ? { operationName: r(def.body.operationName) }
          : {}),
      };
      break;
    default:
      body = def.body;
  }

  let auth: Auth;
  switch (def.auth.type) {
    case "bearer":
      auth = { ...def.auth, token: r(def.auth.token) };
      break;
    case "basic":
      auth = { ...def.auth, username: r(def.auth.username), password: r(def.auth.password) };
      break;
    case "apikey":
      auth = { ...def.auth, key: r(def.auth.key), value: r(def.auth.value) };
      break;
    default:
      auth = def.auth;
  }

  const assertions: Assertion[] = def.assertions.map((a) =>
    a.enabled
      ? {
          ...a,
          ...(a.path !== undefined ? { path: r(a.path) } : {}),
          ...(a.expected !== undefined ? { expected: r(a.expected) } : {}),
        }
      : a,
  );

  // Only the path: the variable name is where the value goes, so it is never resolved.
  const captures: Capture[] = def.captures.map((c) =>
    c.enabled && c.path !== undefined ? { ...c, path: r(c.path) } : c,
  );

  return {
    request: {
      ...def,
      url: r(def.url),
      params: kv(def.params),
      headers: kv(def.headers),
      body,
      auth,
      assertions,
      captures,
    },
    unresolved: [...track.unresolved],
    secrets: [...track.secrets],
  };
}

/** Resolve the auth inherited from parents, so it can be sent too. */
export function resolveAuthVariables(auth: Auth | undefined, ctx: VariableContext): ResolvedAuth {
  const track: Tracker = { unresolved: new Set(), secrets: new Set() };
  const r = (s: string): string => resolveString(s, ctx, track);
  let out: Auth | undefined = auth;
  if (auth?.type === "bearer") out = { ...auth, token: r(auth.token) };
  else if (auth?.type === "basic")
    out = { ...auth, username: r(auth.username), password: r(auth.password) };
  else if (auth?.type === "apikey") out = { ...auth, key: r(auth.key), value: r(auth.value) };
  return { auth: out, unresolved: [...track.unresolved], secrets: [...track.secrets] };
}

export type ResolvedAuth = { auth: Auth | undefined; unresolved: string[]; secrets: string[] };
