import { describe, expect, it } from "vitest";
import {
  MASK,
  RequestBuildError,
  authParts,
  authSecrets,
  encodeFormUrlencoded,
  graphqlPayload,
  maskHeaders,
  maskRequestDef,
  maskText,
  newKeyValue,
  newRequestDef,
  paramsFromUrl,
  parseQuery,
  resolveAuth,
  urlWithParams,
  utf8ToBase64,
  type Auth,
  type KeyValue,
} from "../src/index.js";

describe("parseQuery", () => {
  it("reads raw pairs, keeping encoding, empty values and the hash out", () => {
    expect(parseQuery("https://x.dev/a?b=1&c&d=a%20b&e=x=y#frag")).toEqual([
      { key: "b", value: "1" },
      { key: "c", value: "" },
      { key: "d", value: "a%20b" },
      { key: "e", value: "x=y" },
    ]);
  });
  it("returns nothing without a query", () => {
    expect(parseQuery("https://x.dev/a")).toEqual([]);
    expect(parseQuery("https://x.dev/a?")).toEqual([]);
    expect(parseQuery("https://x.dev/a?&&")).toEqual([]);
  });
  it("keeps {{variables}} untouched", () => {
    expect(parseQuery("{{base}}/u?id={{userId}}")).toEqual([{ key: "id", value: "{{userId}}" }]);
  });
});

describe("paramsFromUrl", () => {
  it("reuses ids by position and keeps disabled rows at the end", () => {
    const a = newKeyValue("a", "1");
    const off = newKeyValue("off", "x", false);
    const b = newKeyValue("b", "2");
    const next = paramsFromUrl("https://x.dev?a=10&b=20&c=30", [a, off, b]);
    expect(next.map((p) => [p.key, p.value, p.enabled])).toEqual([
      ["a", "10", true],
      ["b", "20", true],
      ["c", "30", true],
      ["off", "x", false],
    ]);
    expect(next[0]!.id).toBe(a.id);
    expect(next[1]!.id).toBe(b.id);
    expect(next[3]!.id).toBe(off.id);
  });
  it("drops enabled rows that were removed from the URL", () => {
    const rows = [newKeyValue("a", "1"), newKeyValue("b", "2")];
    expect(paramsFromUrl("https://x.dev", rows)).toEqual([]);
  });
});

describe("urlWithParams", () => {
  it("writes enabled rows back, keeping the hash", () => {
    const rows: KeyValue[] = [
      newKeyValue("a", "1"),
      newKeyValue("skip", "x", false),
      newKeyValue("flag", ""),
      newKeyValue("", ""),
    ];
    expect(urlWithParams("https://x.dev/p?old=1#h", rows)).toBe("https://x.dev/p?a=1&flag#h");
  });
  it("removes the query when nothing is enabled", () => {
    expect(urlWithParams("https://x.dev/p?a=1", [newKeyValue("a", "1", false)])).toBe(
      "https://x.dev/p",
    );
  });
  it("round-trips with paramsFromUrl", () => {
    const url = "{{base}}/search?q=a%20b&page=2&raw";
    expect(urlWithParams(url, paramsFromUrl(url, []))).toBe(url);
  });
});

describe("resolveAuth", () => {
  const bearer: Auth = { type: "bearer", token: "t" };
  const basic: Auth = { type: "basic", username: "u", password: "p" };
  it("uses the request's own auth unless it inherits", () => {
    expect(resolveAuth(bearer, [basic])).toBe(bearer);
  });
  it("walks up to the first parent that doesn't inherit", () => {
    expect(resolveAuth({ type: "inherit" }, [{ type: "inherit" }, undefined, basic, bearer])).toBe(
      basic,
    );
  });
  it("falls back to none", () => {
    expect(resolveAuth({ type: "inherit" }, [{ type: "inherit" }])).toEqual({ type: "none" });
    expect(resolveAuth({ type: "inherit" })).toEqual({ type: "none" });
  });
});

describe("authParts", () => {
  it("builds a bearer header", () => {
    expect(authParts({ type: "bearer", token: "abc" })).toEqual({
      headers: [["Authorization", "Bearer abc"]],
      query: [],
    });
    expect(authParts({ type: "bearer", token: "" }).headers).toEqual([]);
  });
  it("builds a basic header from UTF-8 credentials", () => {
    expect(authParts({ type: "basic", username: "user", password: "pässword" }).headers).toEqual([
      ["Authorization", `Basic ${Buffer.from("user:pässword").toString("base64")}`],
    ]);
    expect(authParts({ type: "basic", username: "", password: "" }).headers).toEqual([]);
  });
  it("puts an API key in a header or the query", () => {
    expect(authParts({ type: "apikey", key: " X-Key ", value: "v", in: "header" })).toEqual({
      headers: [["X-Key", "v"]],
      query: [],
    });
    expect(authParts({ type: "apikey", key: "key", value: "v", in: "query" })).toEqual({
      headers: [],
      query: [["key", "v"]],
    });
    expect(authParts({ type: "apikey", key: " ", value: "v", in: "query" }).query).toEqual([]);
  });
  it("adds nothing for none and inherit", () => {
    expect(authParts({ type: "none" })).toEqual({ headers: [], query: [] });
    expect(authParts({ type: "inherit" })).toEqual({ headers: [], query: [] });
  });
  it("encodes base64 like Node does", () => {
    expect(utf8ToBase64("✓ ok")).toBe(Buffer.from("✓ ok").toString("base64"));
  });
});

describe("encodeFormUrlencoded", () => {
  it("encodes enabled fields with + for spaces", () => {
    const fields = [
      newKeyValue("name", "Ada Lovelace"),
      newKeyValue("sym", "a&b=c"),
      newKeyValue("off", "x", false),
      newKeyValue("", "nokey"),
    ];
    expect(encodeFormUrlencoded(fields)).toBe("name=Ada+Lovelace&sym=a%26b%3Dc");
  });
});

describe("graphqlPayload", () => {
  it("builds query, variables and operation name", () => {
    const out = graphqlPayload({
      type: "graphql",
      query: "query Q($id: ID!) { user(id: $id) { id } }",
      variables: '{"id": "1"}',
      operationName: " Q ",
    });
    expect(JSON.parse(out)).toEqual({
      query: "query Q($id: ID!) { user(id: $id) { id } }",
      variables: { id: "1" },
      operationName: "Q",
    });
  });
  it("uses empty variables and leaves out a blank operation name", () => {
    const out = graphqlPayload({
      type: "graphql",
      query: "{ a }",
      variables: " ",
      operationName: "",
    });
    expect(JSON.parse(out)).toEqual({ query: "{ a }", variables: {} });
  });
  it("rejects variables that aren't a JSON object", () => {
    expect(() => graphqlPayload({ type: "graphql", query: "{a}", variables: "{bad" })).toThrow(
      RequestBuildError,
    );
    expect(() => graphqlPayload({ type: "graphql", query: "{a}", variables: "[1]" })).toThrow(
      /must be a JSON object/,
    );
    expect(() => graphqlPayload({ type: "graphql", query: "{a}", variables: "null" })).toThrow(
      /must be a JSON object/,
    );
  });
});

describe("masking", () => {
  it("masks secret values, longest first", () => {
    expect(maskText("token=abc123 short=abc", ["abc", "abc123", ""])).toBe(
      `token=${MASK} short=${MASK}`,
    );
  });
  it("lists auth secrets", () => {
    expect(authSecrets({ type: "bearer", token: "t" })).toEqual(["t"]);
    expect(authSecrets({ type: "basic", username: "u", password: "p" })).toEqual(["p"]);
    expect(authSecrets({ type: "apikey", key: "k", value: "v", in: "query" })).toEqual(["v"]);
    expect(authSecrets({ type: "none" })).toEqual([]);
  });
  it("masks sensitive headers and secrets inside other headers", () => {
    expect(
      maskHeaders(
        [
          ["Authorization", "Bearer x"],
          ["Cookie", "s=1"],
          ["X-Trace", "has-secret-inside"],
          ["Accept", "*/*"],
        ],
        ["secret"],
      ),
    ).toEqual([
      ["Authorization", MASK],
      ["Cookie", MASK],
      ["X-Trace", `has-${MASK}-inside`],
      ["Accept", "*/*"],
    ]);
  });

  it("masks credentials everywhere in a request", () => {
    const def = newRequestDef({
      url: "https://x.dev/?key=k3y",
      params: [newKeyValue("key", "k3y")],
      headers: [newKeyValue(" authorization ", "Bearer zzz"), newKeyValue("X-Note", "k3y!")],
      auth: { type: "apikey", key: "key", value: "k3y", in: "query" },
      body: { type: "json", text: '{"k":"k3y"}' },
    });
    const masked = maskRequestDef(def);
    expect(masked.url).toBe(`https://x.dev/?key=${MASK}`);
    expect(masked.params[0]!.value).toBe(MASK);
    expect(masked.headers.map((h) => h.value)).toEqual([MASK, `${MASK}!`]);
    expect(masked.auth).toEqual({ type: "apikey", key: "key", value: MASK, in: "query" });
    expect(masked.body).toEqual({ type: "json", text: `{"k":"${MASK}"}` });
    expect(def.auth).toEqual({ type: "apikey", key: "key", value: "k3y", in: "query" });
  });

  it("masks every body type and each auth type", () => {
    const s = ["s3"];
    const text = maskRequestDef(newRequestDef({ body: { type: "text", text: "s3" } }), s);
    expect(text.body).toEqual({ type: "text", text: MASK });
    const form = maskRequestDef(
      newRequestDef({ body: { type: "form-urlencoded", fields: [newKeyValue("a", "s3")] } }),
      s,
    );
    expect(form.body.type === "form-urlencoded" && form.body.fields[0]!.value).toBe(MASK);
    const multi = maskRequestDef(
      newRequestDef({
        body: { type: "multipart", fields: [{ ...newKeyValue("a", "s3"), kind: "text" }] },
      }),
      s,
    );
    expect(multi.body.type === "multipart" && multi.body.fields[0]!.value).toBe(MASK);
    const gql = maskRequestDef(
      newRequestDef({ body: { type: "graphql", query: "{a}", variables: '{"t":"s3"}' } }),
      s,
    );
    expect(gql.body.type === "graphql" && gql.body.variables).toBe(`{"t":"${MASK}"}`);
    expect(maskRequestDef(newRequestDef(), s).body).toEqual({ type: "none" });

    expect(maskRequestDef(newRequestDef({ auth: { type: "bearer", token: "t" } })).auth).toEqual({
      type: "bearer",
      token: MASK,
    });
    expect(
      maskRequestDef(newRequestDef({ auth: { type: "basic", username: "u", password: "p" } })).auth,
    ).toEqual({ type: "basic", username: "u", password: MASK });
    expect(maskRequestDef(newRequestDef({ auth: { type: "bearer", token: "" } })).auth).toEqual({
      type: "bearer",
      token: "",
    });
    expect(
      maskRequestDef(newRequestDef({ auth: { type: "basic", username: "u", password: "" } })).auth,
    ).toEqual({ type: "basic", username: "u", password: "" });
    expect(
      maskRequestDef(newRequestDef({ auth: { type: "apikey", key: "k", value: "", in: "header" } }))
        .auth,
    ).toEqual({ type: "apikey", key: "k", value: "", in: "header" });
  });
});
