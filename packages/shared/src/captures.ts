import {
  asText,
  lazyJson,
  MISSING,
  readValue,
  ReadError,
  type ResponseSubject,
} from "./response-value.js";
import type { Capture } from "./schemas.js";
import { VARIABLE_NAME } from "./variables.js";

/** Captured values longer than this are refused rather than stored in an environment. */
export const MAX_CAPTURE_LENGTH = 100_000;

export type CaptureOutcome =
  | { id: string; variable: string; ok: true; value: string; secret: boolean }
  | { id: string; variable: string; ok: false; message: string };

const SOURCE_LABELS: Record<Capture["source"], string> = {
  jsonpath: "JSONPath",
  header: "Header",
  status: "Status",
  body_text: "Body",
};

/** Describe a capture in plain words, e.g. `{{token}} from JSONPath $.token`. */
export function describeCapture(c: Capture): string {
  const from =
    c.source === "jsonpath" || c.source === "header"
      ? `${SOURCE_LABELS[c.source]} ${c.path ?? ""}`.trim()
      : SOURCE_LABELS[c.source];
  return `{{${c.variable.trim()}}} from ${from}`;
}

/** Read every enabled capture's value from a response. Nothing is saved here. */
export function runCaptures(
  captures: readonly Capture[],
  subject: ResponseSubject,
): CaptureOutcome[] {
  const json = lazyJson(subject.bodyText);
  return captures
    .filter((c) => c.enabled)
    .map((c): CaptureOutcome => {
      const variable = c.variable.trim();
      const fail = (reason: string): CaptureOutcome => ({
        id: c.id,
        variable,
        ok: false,
        message: `${describeCapture(c)}: ${reason}`,
      });
      if (variable === "") return fail("Enter a variable name.");
      if (!VARIABLE_NAME.test(variable)) {
        return fail(`"${variable}" isn't a valid variable name. Use letters, digits, _ . or -.`);
      }
      try {
        const value = readValue(c.source, c.path, subject, json);
        if (value === MISSING) return fail("Nothing was found.");
        // Strings as they are; numbers, objects and several JSONPath matches as JSON.
        const text = asText(value);
        if (text.length > MAX_CAPTURE_LENGTH) {
          return fail(
            `The value is longer than ${MAX_CAPTURE_LENGTH.toLocaleString("en")} characters.`,
          );
        }
        return { id: c.id, variable, ok: true, value: text, secret: c.secret ?? false };
      } catch (err) {
        if (err instanceof ReadError) return fail(err.message);
        throw err;
      }
    });
}
