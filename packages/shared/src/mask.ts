import type { Auth, RequestDef } from "./schemas.js";

export const MASK = "••••••";

/** Headers whose values are always masked in history and logs. */
export const SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
]);

/** Replace every occurrence of each secret value in a string with the mask. */
export function maskText(text: string, secrets: readonly string[]): string {
  let out = text;
  // Longest first, so a secret that contains another one is masked whole.
  for (const s of [...secrets].filter((x) => x !== "").sort((a, b) => b.length - a.length)) {
    out = out.split(s).join(MASK);
  }
  return out;
}

/** The secret values carried by an auth setting. */
export function authSecrets(auth: Auth): string[] {
  switch (auth.type) {
    case "bearer":
      return [auth.token];
    case "basic":
      return [auth.password];
    case "apikey":
      return [auth.value];
    default:
      return [];
  }
}

/** Mask sensitive header values, and any secret value that appears in other headers. */
export function maskHeaders(
  headers: [string, string][],
  secrets: readonly string[] = [],
): [string, string][] {
  return headers.map(([k, v]) => [
    k,
    SENSITIVE_HEADERS.has(k.toLowerCase()) ? MASK : maskText(v, secrets),
  ]);
}

function maskAuth(auth: Auth): Auth {
  switch (auth.type) {
    case "bearer":
      return { ...auth, token: auth.token === "" ? "" : MASK };
    case "basic":
      return { ...auth, password: auth.password === "" ? "" : MASK };
    case "apikey":
      return { ...auth, value: auth.value === "" ? "" : MASK };
    default:
      return auth;
  }
}

/**
 * A copy of a request that is safe to store in history: auth credentials, sensitive headers and
 * every given secret value are replaced by the mask.
 */
export function maskRequestDef(def: RequestDef, secrets: readonly string[] = []): RequestDef {
  const all = [...secrets, ...authSecrets(def.auth)];
  const kv = <T extends { value: string }>(rows: T[]): T[] =>
    rows.map((r) => ({ ...r, value: maskText(r.value, all) }));
  const body = def.body;
  let maskedBody: RequestDef["body"];
  switch (body.type) {
    case "json":
    case "text":
      maskedBody = { ...body, text: maskText(body.text, all) };
      break;
    case "form-urlencoded":
      maskedBody = { ...body, fields: kv(body.fields) };
      break;
    case "multipart":
      maskedBody = { ...body, fields: kv(body.fields) };
      break;
    case "graphql":
      maskedBody = { ...body, variables: maskText(body.variables, all) };
      break;
    default:
      maskedBody = body;
  }
  return {
    ...def,
    url: maskText(def.url, all),
    params: kv(def.params),
    headers: def.headers.map((h) => ({
      ...h,
      value: SENSITIVE_HEADERS.has(h.key.trim().toLowerCase()) ? MASK : maskText(h.value, all),
    })),
    body: maskedBody,
    auth: maskAuth(def.auth),
  };
}
