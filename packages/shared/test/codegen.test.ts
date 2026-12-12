import { describe, expect, it } from "vitest";
import {
  CODEGEN_LANGUAGES,
  generateCode,
  newKeyValue,
  newRequestDef,
  toHttpParts,
  type RequestDef,
} from "../src/index.js";

const requests: Record<string, RequestDef> = {
  get: newRequestDef({
    url: "https://api.example.test/users?limit=10",
    params: [newKeyValue("limit", "10")],
    headers: [newKeyValue("Accept", "application/json"), newKeyValue("X-Off", "1", false)],
    auth: { type: "bearer", token: "s3cret-token" },
  }),
  json: newRequestDef({
    method: "POST",
    url: "https://api.example.test/users",
    body: { type: "json", text: '{"name":"Ada O\'Brien"}' },
    settings: { timeoutMs: 5000, followRedirects: false, maxRedirects: 10, verifyTls: false },
  }),
  form: newRequestDef({
    method: "POST",
    url: "https://api.example.test/login",
    body: {
      type: "form-urlencoded",
      fields: [newKeyValue("user", "ada"), newKeyValue("pass", "a b&c")],
    },
    auth: { type: "basic", username: "u", password: "p" },
  }),
  multipart: newRequestDef({
    method: "PUT",
    url: "https://api.example.test/upload",
    headers: [newKeyValue("X-A", "1"), newKeyValue("X-A", "2")],
    body: {
      type: "multipart",
      fields: [
        { ...newKeyValue("title", "Hi"), kind: "text" },
        { ...newKeyValue("file", "a.png"), kind: "file", filePath: "/tmp/a.png" },
        { ...newKeyValue("nofile", ""), kind: "file" },
      ],
    },
    auth: { type: "apikey", key: "api_key", value: "k", in: "query" },
  }),
  graphql: newRequestDef({
    method: "POST",
    url: "https://api.example.test/graphql",
    body: { type: "graphql", query: "{ me { id } }", variables: '{"a":1}' },
  }),
  text: newRequestDef({
    method: "PATCH",
    url: "api.example.test/notes",
    body: { type: "text", text: "line 1\nline 2", contentType: "text/csv" },
  }),
};

describe("generateCode snapshots", () => {
  for (const { id } of CODEGEN_LANGUAGES) {
    for (const [name, def] of Object.entries(requests)) {
      it(`${id} — ${name}`, () => {
        expect(generateCode(id, def)).toMatchSnapshot();
      });
    }
  }
});

describe("toHttpParts", () => {
  it("adds auth headers and query params and keeps user headers first", () => {
    const parts = toHttpParts(requests["multipart"]!);
    expect(parts.url).toBe("https://api.example.test/upload?api_key=k");
    const get = toHttpParts(requests["get"]!);
    expect(get.headers).toEqual([
      ["Accept", "application/json"],
      ["Authorization", "Bearer s3cret-token"],
    ]);
  });
  it("uses inherited auth", () => {
    const def = newRequestDef({ url: "https://x.test", auth: { type: "inherit" } });
    expect(
      toHttpParts(def, { parentAuths: [{ type: "bearer", token: "parent" }] }).headers,
    ).toEqual([["Authorization", "Bearer parent"]]);
  });
  it("masks secrets when asked", () => {
    const code = generateCode("curl", requests["get"]!, { secrets: ["s3cret-token"], mask: true });
    expect(code).not.toContain("s3cret-token");
    expect(code).toContain("Bearer ••••••");
    expect(
      generateCode("python", requests["get"]!, { secrets: ["s3cret-token"], mask: false }),
    ).toContain("s3cret-token");
    for (const name of ["json", "form", "multipart"]) {
      const masked = toHttpParts(requests[name]!, { secrets: ["Ada", "a b&c", "Hi"], mask: true });
      expect(JSON.stringify(masked)).not.toMatch(/Ada|a b&c|"Hi"/);
    }
    const basic = toHttpParts(
      newRequestDef({
        url: "https://x.test",
        auth: { type: "basic", username: "u", password: "p" },
      }),
      { mask: true },
    );
    expect(basic.headers).toEqual([["Authorization", "Basic ••••••"]]);
    const apikey = toHttpParts(
      newRequestDef({
        url: "https://x.test",
        auth: { type: "apikey", key: "k", value: "a b", in: "query" },
      }),
      { mask: true },
    );
    expect(apikey.url).toBe("https://x.test?k=••••••");
    const none = toHttpParts(newRequestDef({ url: "x" }), { secrets: ["x"], mask: true });
    expect(none.body).toEqual({ kind: "none" });
  });
  it("still produces a body when GraphQL variables are invalid", () => {
    const def = newRequestDef({
      method: "POST",
      url: "x",
      body: { type: "graphql", query: "{a}", variables: "{bad" },
    });
    expect(toHttpParts(def).body).toEqual({
      kind: "raw",
      text: '{"query":"{a}","variables":"{bad"}',
    });
  });
  it("respects a content type the user set", () => {
    const def = newRequestDef({
      method: "POST",
      url: "x",
      headers: [newKeyValue("content-type", "application/vnd+json")],
      body: { type: "json", text: "{}" },
    });
    expect(toHttpParts(def).headers).toEqual([["content-type", "application/vnd+json"]]);
  });
});
