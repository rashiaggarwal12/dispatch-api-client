import type { Auth } from "./schemas.js";

/** Base64 of the UTF-8 bytes of a string. Works in Node and in the browser. */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Pick the auth that applies to a request. `inherit` walks up the chain of parent auths
 * (nearest folder first, collection last); the first one that isn't `inherit` wins, and if
 * there is none the request is sent without auth.
 */
export function resolveAuth(own: Auth, parents: (Auth | undefined)[] = []): Auth {
  if (own.type !== "inherit") return own;
  for (const auth of parents) {
    if (auth && auth.type !== "inherit") return auth;
  }
  return { type: "none" };
}

export type AuthParts = { headers: [string, string][]; query: [string, string][] };

/** The headers and query params an auth setting adds to a request. */
export function authParts(auth: Auth): AuthParts {
  switch (auth.type) {
    case "bearer":
      return auth.token === ""
        ? { headers: [], query: [] }
        : { headers: [["Authorization", `Bearer ${auth.token}`]], query: [] };
    case "basic":
      return auth.username === "" && auth.password === ""
        ? { headers: [], query: [] }
        : {
            headers: [
              ["Authorization", `Basic ${utf8ToBase64(`${auth.username}:${auth.password}`)}`],
            ],
            query: [],
          };
    case "apikey":
      if (auth.key.trim() === "") return { headers: [], query: [] };
      return auth.in === "header"
        ? { headers: [[auth.key.trim(), auth.value]], query: [] }
        : { headers: [], query: [[auth.key.trim(), auth.value]] };
    case "none":
    case "inherit":
      return { headers: [], query: [] };
  }
}
