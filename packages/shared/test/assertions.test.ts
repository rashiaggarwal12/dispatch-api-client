import { describe, expect, it } from "vitest";
import {
  describeAssertion,
  runAssertions,
  type Assertion,
  type AssertionSubject,
} from "../src/index.js";

const subject: AssertionSubject = {
  status: 201,
  headers: [
    ["Content-Type", "application/json"],
    ["Set-Cookie", "a=1"],
    ["Set-Cookie", "b=2"],
    ["X-Count", "42"],
    ["X-Flag", "true"],
  ],
  bodyText: JSON.stringify({
    data: [{ id: 7, name: "Ada", tags: ["x", "y"], active: true, meta: null }],
    total: 1,
    nested: { a: { b: 1 } },
  }),
  timeMs: 120,
  sizeBytes: 2048,
};

let n = 0;
function a(partial: Partial<Assertion> & Pick<Assertion, "source" | "operator">): Assertion {
  return { id: `a${n++}`, enabled: true, ...partial };
}
function one(partial: Partial<Assertion> & Pick<Assertion, "source" | "operator">, s = subject) {
  return runAssertions([a(partial)], s)[0]!;
}

describe("assertion sources", () => {
  it("reads status, time, size and body text", () => {
    expect(one({ source: "status", operator: "eq", expected: "201" }).passed).toBe(true);
    expect(one({ source: "response_time_ms", operator: "lt", expected: "500" }).passed).toBe(true);
    expect(one({ source: "size_bytes", operator: "gte", expected: "2048" }).passed).toBe(true);
    expect(one({ source: "body_text", operator: "contains", expected: '"Ada"' }).passed).toBe(true);
  });
  it("reads headers case-insensitively and joins repeated ones", () => {
    expect(
      one({ source: "header", path: "content-type", operator: "eq", expected: "application/json" })
        .passed,
    ).toBe(true);
    expect(
      one({ source: "header", path: "set-cookie", operator: "eq", expected: "a=1, b=2" }).passed,
    ).toBe(true);
    expect(one({ source: "header", path: "x-missing", operator: "not_exists" }).passed).toBe(true);
    const noName = one({ source: "header", operator: "exists" });
    expect(noName).toMatchObject({ passed: false, message: "Header exists: Enter a header name." });
  });
  it("reads JSONPath values", () => {
    expect(
      one({ source: "jsonpath", path: "$.data[0].id", operator: "eq", expected: "7" }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[*].name", operator: "eq", expected: "Ada" }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$..tags[*]", operator: "eq", expected: '["x","y"]' }).passed,
    ).toBe(true);
    expect(one({ source: "jsonpath", path: "$.nope", operator: "not_exists" }).passed).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.nope", operator: "eq", expected: "1" }),
    ).toMatchObject({
      passed: false,
      message: "JSONPath $.nope equals 1: Nothing was found.",
    });
    expect(one({ source: "jsonpath", operator: "exists" }).message).toMatch(/Enter a JSONPath/);
  });
  it("fails jsonpath assertions on non-JSON bodies", () => {
    const r = one(
      { source: "jsonpath", path: "$.a", operator: "exists" },
      { ...subject, bodyText: "<html>" },
    );
    expect(r).toMatchObject({
      passed: false,
      message: "JSONPath $.a exists: Response is not JSON",
    });
  });
  it("never evaluates script expressions in JSONPath", () => {
    const r = one({ source: "jsonpath", path: "$.data[?(@.id == 7)]", operator: "exists" });
    expect(r.passed).toBe(false);
    expect(r.message).toMatch(/Invalid JSONPath|doesn't exist/);
  });
});

describe("assertion operators", () => {
  it("compares JSON values when expected parses as JSON", () => {
    expect(
      one({ source: "jsonpath", path: "$.data[0].active", operator: "eq", expected: "true" })
        .passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[0].meta", operator: "eq", expected: "null" }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.nested", operator: "eq", expected: '{"a":{"b":1}}' })
        .passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.nested", operator: "eq", expected: '{"a":{"b":2}}' })
        .passed,
    ).toBe(false);
    expect(
      one({ source: "jsonpath", path: "$.nested", operator: "eq", expected: '{"a":{"b":1},"c":1}' })
        .passed,
    ).toBe(false);
    expect(
      one({
        source: "jsonpath",
        path: "$.data[0].tags",
        operator: "eq",
        expected: '{"0":"x","1":"y"}',
      }).passed,
    ).toBe(false);
    expect(
      one({ source: "jsonpath", path: "$.data[0].id", operator: "neq", expected: "8" }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[0].id", operator: "neq", expected: "7" }).passed,
    ).toBe(false);
  });
  it("coerces string sources that hold JSON", () => {
    expect(one({ source: "header", path: "x-count", operator: "eq", expected: "42" }).passed).toBe(
      true,
    );
    expect(one({ source: "header", path: "x-flag", operator: "eq", expected: "true" }).passed).toBe(
      true,
    );
    expect(one({ source: "body_text", operator: "eq", expected: subject.bodyText }).passed).toBe(
      true,
    );
  });
  it("compares strings when expected is not JSON", () => {
    expect(
      one({ source: "jsonpath", path: "$.data[0].name", operator: "eq", expected: "Ada" }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[0].name", operator: "eq", expected: '"Ada"' }).passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[0].id", operator: "eq", expected: "seven" }).passed,
    ).toBe(false);
    expect(
      one({ source: "header", path: "content-type", operator: "eq", expected: "123" }).passed,
    ).toBe(false);
  });
  it("needs numbers for numeric operators", () => {
    expect(one({ source: "status", operator: "gt", expected: "200" }).passed).toBe(true);
    expect(one({ source: "status", operator: "lte", expected: "200" }).passed).toBe(false);
    expect(one({ source: "header", path: "x-count", operator: "gte", expected: "42" }).passed).toBe(
      true,
    );
    expect(one({ source: "status", operator: "lt", expected: "abc" }).message).toMatch(
      /The expected value is not a number/,
    );
    expect(
      one({ source: "header", path: "content-type", operator: "gt", expected: "1" }).message,
    ).toMatch(/The actual value is not a number/);
    expect(one({ source: "status", operator: "gt", expected: "" }).passed).toBe(false);
  });
  it("checks contains on text and arrays", () => {
    expect(
      one({ source: "jsonpath", path: "$.data[0].tags", operator: "contains", expected: "y" })
        .passed,
    ).toBe(true);
    expect(
      one({ source: "jsonpath", path: "$.data[0].tags", operator: "not_contains", expected: "z" })
        .passed,
    ).toBe(true);
    expect(one({ source: "body_text", operator: "not_contains", expected: "Ada" }).passed).toBe(
      false,
    );
  });
  it("matches regular expressions", () => {
    expect(
      one({
        source: "header",
        path: "content-type",
        operator: "matches_regex",
        expected: "^application/",
      }).passed,
    ).toBe(true);
    expect(one({ source: "status", operator: "matches_regex", expected: "^5" }).passed).toBe(false);
    expect(one({ source: "status", operator: "matches_regex", expected: "(" }).message).toMatch(
      /not a valid regular expression/,
    );
  });
  it("checks types", () => {
    const t = (path: string, type: string) =>
      one({ source: "jsonpath", path, operator: "is_type", expected: type }).passed;
    expect(t("$.data", "array")).toBe(true);
    expect(t("$.nested", "object")).toBe(true);
    expect(t("$.total", "number")).toBe(true);
    expect(t("$.data[0].name", "string")).toBe(true);
    expect(t("$.data[0].active", "boolean")).toBe(true);
    expect(t("$.data[0].meta", "null")).toBe(true);
    expect(t("$.total", "string")).toBe(false);
    expect(one({ source: "status", operator: "is_type", expected: "date" }).message).toMatch(
      /Type must be one of/,
    );
  });
  it("checks existence", () => {
    expect(one({ source: "status", operator: "exists" }).passed).toBe(true);
    expect(one({ source: "status", operator: "not_exists" }).passed).toBe(false);
    expect(one({ source: "header", path: "x-nope", operator: "exists" }).passed).toBe(false);
  });
});

describe("assertion results", () => {
  it("skips disabled assertions and reports actual values", () => {
    const results = runAssertions(
      [
        a({ source: "status", operator: "eq", expected: "200" }),
        { ...a({ source: "status", operator: "eq", expected: "1" }), enabled: false },
      ],
      subject,
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      passed: false,
      actual: "201",
      message: "Status equals 200, but got 201",
    });
  });
  it("shortens long actual values", () => {
    const r = one(
      { source: "body_text", operator: "eq", expected: "x" },
      { ...subject, bodyText: "y".repeat(500) },
    );
    expect(r.actual!.length).toBe(201);
  });
  it("describes assertions in words", () => {
    expect(describeAssertion(a({ source: "header", path: "ETag", operator: "exists" }))).toBe(
      "Header ETag exists",
    );
    expect(describeAssertion(a({ source: "size_bytes", operator: "lt", expected: "10" }))).toBe(
      "Size is less than 10",
    );
    expect(describeAssertion(a({ source: "jsonpath", operator: "eq" }))).toBe("JSONPath equals");
  });
});
