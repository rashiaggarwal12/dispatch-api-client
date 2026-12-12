import { newId } from "./factories.js";
import type { KeyValue } from "./schemas.js";

/** Split a URL into the part before the query, the raw query string and the hash. */
function splitUrl(url: string): { base: string; query: string | null; hash: string } {
  const hashIndex = url.indexOf("#");
  const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf("?");
  if (queryIndex === -1) return { base: withoutHash, query: null, hash };
  return { base: withoutHash.slice(0, queryIndex), query: withoutHash.slice(queryIndex + 1), hash };
}

/**
 * Read the query string of a URL as raw key/value pairs. Values are kept exactly as typed (not
 * percent-decoded), so the URL and the params table round-trip without changing what is sent.
 */
export function parseQuery(url: string): { key: string; value: string }[] {
  const { query } = splitUrl(url);
  if (query === null || query === "") return [];
  return query
    .split("&")
    .filter((part) => part !== "")
    .map((part) => {
      const eq = part.indexOf("=");
      return eq === -1
        ? { key: part, value: "" }
        : { key: part.slice(0, eq), value: part.slice(eq + 1) };
    });
}

/**
 * The user edited the URL: rebuild the params table from its query string. Row ids are reused
 * by position so React keys stay stable, and disabled rows (which aren't in the URL) are kept
 * at the end.
 */
export function paramsFromUrl(url: string, existing: KeyValue[]): KeyValue[] {
  const enabled = existing.filter((p) => p.enabled);
  const disabled = existing.filter((p) => !p.enabled);
  const fromUrl = parseQuery(url).map(({ key, value }, i): KeyValue => {
    const prev = enabled[i];
    return prev ? { ...prev, key, value } : { id: newId(), key, value, enabled: true };
  });
  return [...fromUrl, ...disabled];
}

/** The user edited the params table: write the enabled rows back into the URL's query string. */
export function urlWithParams(url: string, params: KeyValue[]): string {
  const { base, hash } = splitUrl(url);
  const query = params
    .filter((p) => p.enabled && (p.key !== "" || p.value !== ""))
    .map((p) => (p.value === "" ? p.key : `${p.key}=${p.value}`))
    .join("&");
  return `${base}${query ? `?${query}` : ""}${hash}`;
}
