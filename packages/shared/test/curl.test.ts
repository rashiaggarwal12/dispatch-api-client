import { describe, expect, it } from "vitest";
import {
  CurlParseError,
  looksLikeCurl,
  parseCurl,
  tokenize,
  type RequestBody,
} from "../src/index.js";
import { fixture } from "./fixtures.js";

type Expect = {
  method?: string;
  url?: string;
  params?: [string, string][];
  headers?: [string, string][];
  body?: { type: RequestBody["type"]; text?: string; contentType?: string; fields?: unknown[] };
  auth?: unknown;
  settings?: Record<string, unknown>;
  warnings?: string[];
};
const cases = fixture<{ name: string; command: string; expect: Expect }[]>("curl/commands.json");

describe("parseCurl fixture table", () => {
  it("has at least 20 commands", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
  });

  it.each(cases)("$name", ({ command, expect: e }) => {
    const { request: r, warnings } = parseCurl(command);
    if (e.method) expect(r.method).toBe(e.method);
    if (e.url) expect(r.url).toBe(e.url);
    if (e.params) expect(r.params.map((p) => [p.key, p.value])).toEqual(e.params);
    if (e.headers) expect(r.headers.map((h) => [h.key, h.value])).toEqual(e.headers);
    if (e.auth) expect(r.auth).toEqual(e.auth);
    if (e.settings) expect(r.settings).toMatchObject(e.settings);
    if (e.warnings) expect(warnings).toEqual(e.warnings);
    if (e.body) {
      expect(r.body.type).toBe(e.body.type);
      if (e.body.text !== undefined) expect("text" in r.body && r.body.text).toBe(e.body.text);
      if ("contentType" in e.body)
        expect(r.body.type === "text" && r.body.contentType).toBe(e.body.contentType);
      if (e.body.fields) {
        const fields =
          r.body.type === "multipart"
            ? r.body.fields.map((f) => [
                f.key,
                f.value,
                f.kind,
                ...(f.filePath ? [f.filePath] : []),
              ])
            : r.body.type === "form-urlencoded"
              ? r.body.fields.map((f) => [f.key, f.value])
              : [];
        expect(fields).toEqual(e.body.fields);
      }
    }
  });
});

describe("parseCurl errors", () => {
  it.each([
    ["not curl", "wget https://x.test", "must start with curl"],
    ["no url", "curl -H 'A: b'", "No URL"],
    ["missing value", "curl https://x.test -H", "needs a value"],
    ["bad method", "curl -X FETCH https://x.test", "isn't supported"],
    ["open single quote", "curl 'https://x.test", "single quote"],
    ["open double quote", 'curl "https://x.test', "double quote"],
    ["open ansi quote", "curl $'abc", "never closed"],
    ["empty", "   ", "must start with curl"],
  ])("rejects %s", (_n, cmd, msg) => {
    expect(() => parseCurl(cmd)).toThrow(CurlParseError);
    expect(() => parseCurl(cmd)).toThrow(msg);
  });

  it("warns about malformed headers and form fields and extra arguments", () => {
    const { warnings, request } = parseCurl("curl https://x.test -H 'NoColon' -F 'novalue' extra");
    expect(warnings).toEqual([
      "Skipped a header without a colon: NoColon",
      'Skipped a form field without "=": novalue',
      "Skipped extra argument: extra",
    ]);
    expect(request.body).toEqual({ type: "none" });
  });
});

describe("tokenize and detection", () => {
  it("handles backslash escapes outside quotes and ansi escapes", () => {
    expect(tokenize("curl a\\ b $'t\\tr\\r\\'q'")).toEqual(["curl", "a b", "t\tr\r'q"]);
  });
  it("detects curl commands", () => {
    expect(looksLikeCurl("  curl https://x")).toBe(true);
    expect(looksLikeCurl("CURL.exe https://x")).toBe(true);
    expect(looksLikeCurl("https://curl.se")).toBe(false);
  });
  it("keeps quoted multipart values and form-string values", () => {
    const { request } = parseCurl(`curl https://x.test -F 'a="quoted"' --form-string 'b=@literal'`);
    expect(
      request.body.type === "multipart" && request.body.fields.map((f) => [f.value, f.kind]),
    ).toEqual([
      ["quoted", "text"],
      ["@literal", "text"],
    ]);
  });
  it("ignores an invalid max time and keeps an unknown content type header", () => {
    const { request } = parseCurl(
      "curl -m abc https://x.test -H 'Content-Type: application/vnd.x+json' -d '{\"a\":1}'",
    );
    expect(request.settings.timeoutMs).toBe(30_000);
    expect(request.body.type).toBe("json");
    expect(request.headers).toHaveLength(1);
  });
  it("keeps malformed percent sequences in form fields", () => {
    const { request } = parseCurl("curl https://x.test -d 'a=%zz'");
    expect(request.body.type === "form-urlencoded" && request.body.fields[0]!.value).toBe("%zz");
  });
  it("encodes data-urlencode values without a key and appends -G data to an existing query", () => {
    const { request } = parseCurl("curl -G 'https://x.test/?a=1' --data-urlencode 'hello world'");
    expect(request.url).toBe("https://x.test/?a=1&hello%20world");
  });
});
