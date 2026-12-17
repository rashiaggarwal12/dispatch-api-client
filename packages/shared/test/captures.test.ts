import { describe, expect, it } from "vitest";
import {
  describeCapture,
  MAX_CAPTURE_LENGTH,
  newRequestDef,
  RequestDefSchema,
  resolveRequest,
  runCaptures,
  type AssertionSubject,
  type Capture,
} from "../src/index.js";

const subject: AssertionSubject = {
  status: 201,
  headers: [
    ["Content-Type", "application/json"],
    ["X-Request-Id", "req-9"],
    ["Set-Cookie", "a=1"],
    ["Set-Cookie", "b=2"],
  ],
  bodyText: JSON.stringify({
    token: "abc.def",
    user: { id: 7, admin: false, roles: ["dev", "ops"], meta: null },
    items: [{ id: 1 }, { id: 2 }],
  }),
  timeMs: 50,
  sizeBytes: 100,
};

let n = 0;
function c(partial: Partial<Capture> & Pick<Capture, "source" | "variable">): Capture {
  return { id: `c${n++}`, enabled: true, ...partial };
}
function one(partial: Partial<Capture> & Pick<Capture, "source" | "variable">, s = subject) {
  return runCaptures([c(partial)], s)[0]!;
}

describe("runCaptures", () => {
  it("reads strings as they are and other JSON values as JSON", () => {
    expect(one({ source: "jsonpath", path: "$.token", variable: "token" })).toMatchObject({
      ok: true,
      variable: "token",
      value: "abc.def",
      secret: false,
    });
    expect(one({ source: "jsonpath", path: "$.user.id", variable: "id" })).toMatchObject({
      value: "7",
    });
    expect(one({ source: "jsonpath", path: "$.user.admin", variable: "x" })).toMatchObject({
      value: "false",
    });
    expect(one({ source: "jsonpath", path: "$.user.meta", variable: "x" })).toMatchObject({
      value: "null",
    });
    expect(one({ source: "jsonpath", path: "$.user.roles", variable: "x" })).toMatchObject({
      value: '["dev","ops"]',
    });
    // Several matches become a JSON array.
    expect(one({ source: "jsonpath", path: "$.items[*].id", variable: "ids" })).toMatchObject({
      value: "[1,2]",
    });
  });

  it("reads headers case-insensitively, the status and the whole body", () => {
    expect(one({ source: "header", path: "x-request-id", variable: "rid" })).toMatchObject({
      value: "req-9",
    });
    expect(one({ source: "header", path: "Set-Cookie", variable: "k" })).toMatchObject({
      value: "a=1, b=2",
    });
    expect(one({ source: "status", variable: "code" })).toMatchObject({ value: "201" });
    expect(one({ source: "body_text", variable: "raw" })).toMatchObject({
      value: subject.bodyText,
    });
  });

  it("trims the variable name and passes the secret flag on", () => {
    expect(
      one({ source: "jsonpath", path: "$.token", variable: "  token ", secret: true }),
    ).toMatchObject({ ok: true, variable: "token", secret: true });
  });

  it("explains what went wrong, naming the capture", () => {
    const fail = (partial: Parameters<typeof one>[0], s = subject): string => {
      const r = one(partial, s);
      if (r.ok) throw new Error("expected a failure");
      return r.message;
    };
    expect(fail({ source: "jsonpath", path: "$.nope", variable: "x" })).toBe(
      "{{x}} from JSONPath $.nope: Nothing was found.",
    );
    expect(fail({ source: "header", path: "X-Missing", variable: "x" })).toBe(
      "{{x}} from Header X-Missing: Nothing was found.",
    );
    expect(fail({ source: "jsonpath", path: "", variable: "x" })).toMatch(/Enter a JSONPath/);
    expect(fail({ source: "header", variable: "x" })).toMatch(/Enter a header name/);
    expect(fail({ source: "status", variable: "" })).toMatch(/Enter a variable name/);
    expect(fail({ source: "status", variable: "has space" })).toMatch(
      /"has space" isn't a valid variable name/,
    );
    expect(fail({ source: "status", variable: "$uuid" })).toMatch(/isn't a valid variable name/);
    expect(fail({ source: "jsonpath", path: "$.items[?(@.id == 1)]", variable: "x" })).toMatch(
      /Invalid JSONPath: Eval \[\?\(expr\)\] prevented/,
    );
    expect(
      fail({ source: "jsonpath", path: "$.a", variable: "x" }, { ...subject, bodyText: "<html>" }),
    ).toMatch(/Response is not JSON/);
    const big = { ...subject, bodyText: "x".repeat(MAX_CAPTURE_LENGTH + 1) };
    expect(fail({ source: "body_text", variable: "x" }, big)).toMatch(/longer than 100,000/);
  });

  it("skips disabled captures and keeps the order of the rest", () => {
    const out = runCaptures(
      [
        c({ source: "status", variable: "a" }),
        c({ source: "status", variable: "b", enabled: false }),
        c({ source: "jsonpath", path: "$.token", variable: "c" }),
      ],
      subject,
    );
    expect(out.map((o) => o.variable)).toEqual(["a", "c"]);
    expect(runCaptures([], subject)).toEqual([]);
  });

  it("never runs filter expressions as JavaScript", () => {
    const r = one({
      source: "jsonpath",
      path: "$.items[?(@.id == 1 && globalThis.pwned = true)]",
      variable: "x",
    });
    expect(r.ok).toBe(false);
    expect((globalThis as { pwned?: boolean }).pwned).toBeUndefined();
  });
});

describe("describeCapture", () => {
  it("names the variable and where it comes from", () => {
    expect(describeCapture(c({ source: "jsonpath", path: "$.token", variable: "token" }))).toBe(
      "{{token}} from JSONPath $.token",
    );
    expect(describeCapture(c({ source: "header", path: "ETag", variable: "etag" }))).toBe(
      "{{etag}} from Header ETag",
    );
    expect(describeCapture(c({ source: "status", variable: "code" }))).toBe("{{code}} from Status");
    expect(describeCapture(c({ source: "body_text", variable: "b" }))).toBe("{{b}} from Body");
  });
});

describe("captures in requests", () => {
  it("defaults to none for requests saved before request chaining", () => {
    const { captures: _c, ...old } = newRequestDef();
    expect(RequestDefSchema.parse(old).captures).toEqual([]);
    // Each parse gets its own array.
    const a = RequestDefSchema.parse(old);
    const b = RequestDefSchema.parse(old);
    a.captures.push(c({ source: "status", variable: "x" }));
    expect(b.captures).toEqual([]);
  });

  it("resolves variables in capture paths but never in the variable name", () => {
    const def = newRequestDef({
      captures: [
        c({ source: "header", path: "{{hdr}}", variable: "{{name}}" }),
        c({ source: "header", path: "{{hdr}}", variable: "off", enabled: false }),
        c({ source: "status", variable: "code" }),
      ],
    });
    const ctx = {
      scopes: [
        {
          name: "Dev",
          variables: [
            { id: "1", key: "hdr", value: "X-Request-Id", enabled: true },
            { id: "2", key: "name", value: "oops", enabled: true },
          ],
        },
      ],
    };
    const [first, disabled, third] = resolveRequest(def, ctx).request.captures;
    expect(first).toMatchObject({ path: "X-Request-Id", variable: "{{name}}" });
    expect(disabled).toMatchObject({ path: "{{hdr}}" });
    expect(third).toMatchObject({ source: "status", variable: "code" });
  });
});
