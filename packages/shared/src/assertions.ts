import { JSONPath } from "jsonpath-plus";
import type { Assertion } from "./schemas.js";

/** What assertions are checked against. */
export type AssertionSubject = {
  status: number;
  headers: [string, string][];
  bodyText: string;
  timeMs: number;
  sizeBytes: number;
};

export type AssertionResult = { id: string; passed: boolean; actual?: string; message: string };

const MISSING = Symbol("missing");
type Value = unknown | typeof MISSING;

const SOURCE_LABELS: Record<Assertion["source"], string> = {
  status: "Status",
  header: "Header",
  jsonpath: "JSONPath",
  body_text: "Body",
  response_time_ms: "Response time",
  size_bytes: "Size",
};

const OPERATOR_LABELS: Record<Assertion["operator"], string> = {
  eq: "equals",
  neq: "does not equal",
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  contains: "contains",
  not_contains: "does not contain",
  exists: "exists",
  not_exists: "does not exist",
  matches_regex: "matches",
  is_type: "is of type",
};

class AssertionError extends Error {}

function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

function asText(v: unknown): string {
  return typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
}

function shorten(s: string, max = 200): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** The value an assertion looks at. Throws AssertionError when it can't be read. */
function extract(a: Assertion, subject: AssertionSubject, json: () => unknown): Value {
  switch (a.source) {
    case "status":
      return subject.status;
    case "response_time_ms":
      return subject.timeMs;
    case "size_bytes":
      return subject.sizeBytes;
    case "body_text":
      return subject.bodyText;
    case "header": {
      const name = (a.path ?? "").trim().toLowerCase();
      if (name === "") throw new AssertionError("Enter a header name.");
      const values = subject.headers.filter(([k]) => k.toLowerCase() === name).map(([, v]) => v);
      return values.length === 0 ? MISSING : values.join(", ");
    }
    case "jsonpath": {
      const path = (a.path ?? "").trim();
      if (path === "") throw new AssertionError("Enter a JSONPath, like $.data[0].id.");
      const doc = json();
      let matches: unknown[];
      try {
        // eval: false — filter and script expressions are never run as JavaScript.
        matches = JSONPath({ path, json: doc as object, wrap: true, eval: false }) as unknown[];
      } catch (err) {
        throw new AssertionError(
          `Invalid JSONPath: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (matches.length === 0) return MISSING;
      return matches.length === 1 ? matches[0] : matches;
    }
  }
}

function numeric(v: unknown, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new AssertionError(`${what} is not a number.`);
  return n;
}

/** Compare per the coercion rules: JSON values when `expected` parses as JSON, else strings. */
function equals(actual: unknown, expected: string, stringSource: boolean): boolean {
  const exp = tryJson(expected);
  if (!exp.ok) return asText(actual) === expected;
  let act = actual;
  if (stringSource && typeof actual === "string") {
    const parsed = tryJson(actual);
    act = parsed.ok ? parsed.value : actual;
  }
  if (typeof act === "string" && typeof exp.value !== "string") return act === expected;
  return deepEqual(act, exp.value);
}

function contains(actual: unknown, expected: string): boolean {
  if (Array.isArray(actual)) return actual.some((item) => equals(item, expected, false));
  return asText(actual).includes(expected);
}

function check(a: Assertion, actual: Value): void {
  const expected = a.expected ?? "";
  const stringSource = a.source === "header" || a.source === "body_text";
  const present = actual !== MISSING;
  switch (a.operator) {
    case "exists":
      if (!present) throw new AssertionError("It doesn't exist.");
      return;
    case "not_exists":
      if (present) throw new AssertionError("It exists.");
      return;
  }
  if (!present) throw new AssertionError("Nothing was found.");
  switch (a.operator) {
    case "eq":
      if (!equals(actual, expected, stringSource)) throw new AssertionError("");
      return;
    case "neq":
      if (equals(actual, expected, stringSource)) throw new AssertionError("");
      return;
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const x = numeric(actual, "The actual value");
      const y = numeric(expected, "The expected value");
      const ok =
        a.operator === "gt"
          ? x > y
          : a.operator === "gte"
            ? x >= y
            : a.operator === "lt"
              ? x < y
              : x <= y;
      if (!ok) throw new AssertionError("");
      return;
    }
    case "contains":
      if (!contains(actual, expected)) throw new AssertionError("");
      return;
    case "not_contains":
      if (contains(actual, expected)) throw new AssertionError("");
      return;
    case "matches_regex": {
      let re: RegExp;
      try {
        re = new RegExp(expected);
      } catch {
        throw new AssertionError(`"${expected}" is not a valid regular expression.`);
      }
      if (!re.test(asText(actual))) throw new AssertionError("");
      return;
    }
    case "is_type": {
      const allowed = ["string", "number", "boolean", "object", "array", "null"];
      if (!allowed.includes(expected)) {
        throw new AssertionError(`Type must be one of: ${allowed.join(", ")}.`);
      }
      if (typeOf(actual) !== expected) throw new AssertionError("");
      return;
    }
  }
}

/** Describe an assertion in plain words, e.g. `Status equals 200`. */
export function describeAssertion(a: Assertion): string {
  const subject =
    a.source === "header" || a.source === "jsonpath"
      ? `${SOURCE_LABELS[a.source]} ${a.path ?? ""}`.trim()
      : SOURCE_LABELS[a.source];
  const needsValue = a.operator !== "exists" && a.operator !== "not_exists";
  return `${subject} ${OPERATOR_LABELS[a.operator]}${needsValue ? ` ${a.expected ?? ""}` : ""}`.trim();
}

/** Run every enabled assertion. No JavaScript is evaluated. */
export function runAssertions(
  assertions: Assertion[],
  subject: AssertionSubject,
): AssertionResult[] {
  let parsed: { ok: true; value: unknown } | { ok: false } | null = null;
  const json = (): unknown => {
    parsed ??= tryJson(subject.bodyText);
    if (!parsed.ok) throw new AssertionError("Response is not JSON");
    return parsed.value;
  };

  return assertions
    .filter((a) => a.enabled)
    .map((a) => {
      const label = describeAssertion(a);
      let actual: Value = MISSING;
      try {
        actual = extract(a, subject, json);
        check(a, actual);
        return {
          id: a.id,
          passed: true,
          ...(actual !== MISSING ? { actual: shorten(asText(actual)) } : {}),
          message: label,
        };
      } catch (err) {
        const reason = err instanceof Error && err.message ? err.message : null;
        const shown = actual !== MISSING ? shorten(asText(actual)) : undefined;
        return {
          id: a.id,
          passed: false,
          ...(shown !== undefined ? { actual: shown } : {}),
          message: reason ? `${label}: ${reason}` : `${label}, but got ${shown ?? "nothing"}`,
        };
      }
    });
}
