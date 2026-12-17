import { JSONPath } from "jsonpath-plus";

/** The parts of a response that assertions and captures read. */
export type ResponseSubject = {
  status: number;
  headers: [string, string][];
  bodyText: string;
  timeMs: number;
  sizeBytes: number;
};

export type ValueSource =
  "status" | "header" | "jsonpath" | "body_text" | "response_time_ms" | "size_bytes";

export const MISSING = Symbol("missing");
export type Value = unknown;

/** A reason a value couldn't be read or checked, shown to the user as is. */
export class ReadError extends Error {}

export function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export function asText(v: unknown): string {
  return typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
}

export function shorten(s: string, max = 200): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Parses the body as JSON once, on first use. */
export function lazyJson(bodyText: string): () => unknown {
  let parsed: { ok: true; value: unknown } | { ok: false } | null = null;
  return () => {
    parsed ??= tryJson(bodyText);
    if (!parsed.ok) throw new ReadError("Response is not JSON");
    return parsed.value;
  };
}

/** The value at `source` (and `path`), or MISSING. Throws ReadError when it can't be read. */
export function readValue(
  source: ValueSource,
  path: string | undefined,
  subject: ResponseSubject,
  json: () => unknown,
): Value {
  switch (source) {
    case "status":
      return subject.status;
    case "response_time_ms":
      return subject.timeMs;
    case "size_bytes":
      return subject.sizeBytes;
    case "body_text":
      return subject.bodyText;
    case "header": {
      const name = (path ?? "").trim().toLowerCase();
      if (name === "") throw new ReadError("Enter a header name.");
      const values = subject.headers.filter(([k]) => k.toLowerCase() === name).map(([, v]) => v);
      return values.length === 0 ? MISSING : values.join(", ");
    }
    case "jsonpath": {
      const p = (path ?? "").trim();
      if (p === "") throw new ReadError("Enter a JSONPath, like $.data[0].id.");
      const doc = json();
      let matches: unknown[];
      try {
        // eval: false — filter and script expressions are never run as JavaScript.
        matches = JSONPath({ path: p, json: doc as object, wrap: true, eval: false }) as unknown[];
      } catch (err) {
        throw new ReadError(
          `Invalid JSONPath: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (matches.length === 0) return MISSING;
      return matches.length === 1 ? matches[0] : matches;
    }
  }
}
