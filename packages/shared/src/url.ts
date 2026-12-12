import type { KeyValue } from "./schemas.js";

/**
 * Encode a query key or value, keeping characters that are already valid in a query
 * (including `%`, so values the user already percent-encoded are sent as typed).
 */
export function encodeQueryComponent(s: string): string {
  return s.replace(/[^A-Za-z0-9\-._~!$'()*,;:@/?%]/g, (c) => encodeURIComponent(c));
}

/** Add `http://` when the user left out the scheme, like most API clients do. */
export function withDefaultScheme(url: string): string {
  const trimmed = url.trim();
  if (trimmed === "") return trimmed;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/**
 * Build the URL that is actually sent. When the params table has rows it is the source of
 * truth and replaces the URL's query string (only enabled rows are sent). When the table is
 * empty the URL's own query string is kept.
 */
export function buildRequestUrl(url: string, params: KeyValue[]): string {
  const full = withDefaultScheme(url);
  if (params.length === 0) return full;
  const hashIndex = full.indexOf("#");
  const withoutHash = hashIndex === -1 ? full : full.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf("?");
  const base = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const query = params
    .filter((p) => p.enabled && p.key !== "")
    .map((p) => `${encodeQueryComponent(p.key)}=${encodeQueryComponent(p.value)}`)
    .join("&");
  return query ? `${base}?${query}` : base;
}
