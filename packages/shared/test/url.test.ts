import { describe, expect, it } from "vitest";
import {
  buildRequestUrl,
  encodeQueryComponent,
  newKeyValue,
  withDefaultScheme,
} from "../src/index.js";

describe("withDefaultScheme", () => {
  it("adds http:// when the scheme is missing", () => {
    expect(withDefaultScheme("localhost:3000/a")).toBe("http://localhost:3000/a");
    expect(withDefaultScheme("  example.com ")).toBe("http://example.com");
  });
  it("keeps an existing scheme and empty input", () => {
    expect(withDefaultScheme("https://x.dev")).toBe("https://x.dev");
    expect(withDefaultScheme("HTTP://x.dev")).toBe("HTTP://x.dev");
    expect(withDefaultScheme("")).toBe("");
  });
});

describe("encodeQueryComponent", () => {
  it("encodes reserved separators but keeps percent escapes", () => {
    expect(encodeQueryComponent("a b&c=d#e+f")).toBe("a%20b%26c%3Dd%23e%2Bf");
    expect(encodeQueryComponent("already%20encoded")).toBe("already%20encoded");
    expect(encodeQueryComponent("$.data[0]")).toBe("$.data%5B0%5D");
  });
});

describe("buildRequestUrl", () => {
  it("keeps the URL query when there are no params", () => {
    expect(buildRequestUrl("https://x.dev/a?b=1", [])).toBe("https://x.dev/a?b=1");
  });
  it("replaces the query with enabled params", () => {
    const params = [
      newKeyValue("q", "hello world"),
      newKeyValue("off", "1", false),
      newKeyValue("", "x"),
    ];
    expect(buildRequestUrl("https://x.dev/a?old=1", params)).toBe(
      "https://x.dev/a?q=hello%20world",
    );
  });
  it("drops the query and fragment when every param is disabled", () => {
    expect(buildRequestUrl("x.dev/a?old=1#frag", [newKeyValue("a", "1", false)])).toBe(
      "http://x.dev/a",
    );
  });
});
