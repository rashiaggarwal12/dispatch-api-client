import { describe, expect, it } from "vitest";
import {
  findVariables,
  lookupVariable,
  newKeyValue,
  newRequestDef,
  resolveAuthVariables,
  resolveRequest,
  resolveString,
  VARIABLE_NAME,
  type VariableContext,
} from "../src/index.js";

const v = (key: string, value: string, extra: { enabled?: boolean; secret?: boolean } = {}) => ({
  key,
  value,
  enabled: extra.enabled ?? true,
  ...(extra.secret ? { secret: true } : {}),
});

const ctx: VariableContext = {
  scopes: [
    {
      name: "env",
      variables: [
        v("host", "env.test"),
        v("token", "t0k3n", { secret: true }),
        v("off", "x", { enabled: false }),
      ],
    },
    {
      name: "collection",
      variables: [v("host", "col.test"), v("path", "/users"), v("off", "from-collection")],
    },
    {
      name: "globals",
      variables: [v("path", "/global"), v("version", "v1"), v("nested", "{{host}}")],
    },
  ],
  now: () => new Date("2026-01-02T03:04:05.678Z"),
  random: () => 0.5,
  uuid: () => "00000000-0000-4000-8000-000000000000",
};

describe("variable names", () => {
  it("accepts the documented pattern", () => {
    expect(VARIABLE_NAME.test("base_url.v2-x")).toBe(true);
    expect(VARIABLE_NAME.test("1abc")).toBe(false);
  });
  it("finds tokens with their positions", () => {
    expect(findVariables("{{a}}/x/{{$uuid}} {{ not }}")).toEqual([
      { name: "a", start: 0, end: 5 },
      { name: "$uuid", start: 8, end: 17 },
    ]);
  });
});

describe("lookupVariable", () => {
  it("follows precedence: environment, then collection, then globals", () => {
    expect(lookupVariable("host", ctx)).toEqual({ value: "env.test", secret: false, scope: "env" });
    expect(lookupVariable("path", ctx)?.scope).toBe("collection");
    expect(lookupVariable("version", ctx)?.scope).toBe("globals");
    expect(lookupVariable("missing", ctx)).toBeUndefined();
  });
  it("ignores disabled variables", () => {
    expect(lookupVariable("off", ctx)).toEqual({
      value: "from-collection",
      secret: false,
      scope: "collection",
    });
  });
  it("lets the last enabled duplicate in a scope win", () => {
    const c: VariableContext = {
      scopes: [
        { name: "s", variables: [v("a", "1"), v("a", "2"), v("a", "3", { enabled: false })] },
      ],
    };
    expect(lookupVariable("a", c)?.value).toBe("2");
  });
  it("marks secrets", () => {
    expect(lookupVariable("token", ctx)?.secret).toBe(true);
  });
});

describe("dynamic variables", () => {
  it("produces each dynamic value", () => {
    expect(resolveString("{{$uuid}}", ctx)).toBe("00000000-0000-4000-8000-000000000000");
    expect(resolveString("{{$timestamp}}", ctx)).toBe("1767323045");
    expect(resolveString("{{$isoTimestamp}}", ctx)).toBe("2026-01-02T03:04:05.678Z");
    expect(resolveString("{{$randomInt}}", ctx)).toBe("500");
    expect(resolveString("{{$randomEmail}}", ctx)).toBe("user500000@example.com");
  });
  it("uses real sources by default", () => {
    const plain: VariableContext = { scopes: [] };
    expect(resolveString("{{$uuid}}", plain)).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number(resolveString("{{$randomInt}}", plain))).toBeLessThanOrEqual(1000);
    expect(Number(resolveString("{{$timestamp}}", plain))).toBeGreaterThan(1_700_000_000);
  });
  it("leaves unknown dynamic names unresolved", () => {
    const track = { unresolved: new Set<string>(), secrets: new Set<string>() };
    expect(resolveString("{{$nope}}", ctx, track)).toBe("{{$nope}}");
    expect([...track.unresolved]).toEqual(["$nope"]);
  });
});

describe("resolveString", () => {
  it("does not resolve values recursively", () => {
    expect(resolveString("{{nested}}", ctx)).toBe("{{host}}");
  });
  it("returns text without tokens unchanged", () => {
    expect(resolveString("plain {{ spaced }}", ctx)).toBe("plain {{ spaced }}");
  });
});

describe("resolveRequest", () => {
  it("resolves every part of a request and reports unresolved names and secrets", () => {
    const def = newRequestDef({
      url: "https://{{host}}{{path}}?v={{version}}",
      params: [
        newKeyValue("v", "{{version}}"),
        { ...newKeyValue("skip", "{{nope2}}"), enabled: false },
      ],
      headers: [
        newKeyValue("Authorization", "Bearer {{token}}"),
        newKeyValue("X-{{version}}", "{{missing}}"),
      ],
      body: { type: "json", text: '{"h":"{{host}}"}' },
      auth: { type: "bearer", token: "{{token}}" },
      assertions: [
        {
          id: "a",
          enabled: true,
          source: "header",
          path: "{{version}}",
          operator: "eq",
          expected: "{{host}}",
        },
        { id: "b", enabled: true, source: "status", operator: "exists" },
        { id: "c", enabled: false, source: "status", operator: "eq", expected: "{{host}}" },
      ],
    });
    const out = resolveRequest(def, ctx);
    expect(out.request.url).toBe("https://env.test/users?v=v1");
    expect(out.request.params.map((p) => p.value)).toEqual(["v1", "{{nope2}}"]);
    expect(out.request.headers.map((h) => [h.key, h.value])).toEqual([
      ["Authorization", "Bearer t0k3n"],
      ["X-v1", "{{missing}}"],
    ]);
    expect(out.request.body).toEqual({ type: "json", text: '{"h":"env.test"}' });
    expect(out.request.auth).toEqual({ type: "bearer", token: "t0k3n" });
    expect(out.request.assertions[0]).toMatchObject({ path: "v1", expected: "env.test" });
    expect(out.request.assertions[1]).toEqual(def.assertions[1]);
    expect(out.request.assertions[2]!.expected).toBe("{{host}}");
    expect(out.unresolved).toEqual(["missing"]);
    expect(out.secrets).toEqual(["t0k3n"]);
    expect(def.url).toContain("{{host}}");
  });

  it("resolves every body type", () => {
    const text = resolveRequest(newRequestDef({ body: { type: "text", text: "{{host}}" } }), ctx)
      .request.body;
    expect(text).toEqual({ type: "text", text: "env.test" });
    const form = resolveRequest(
      newRequestDef({
        body: { type: "form-urlencoded", fields: [newKeyValue("{{version}}", "{{host}}")] },
      }),
      ctx,
    ).request.body;
    expect(form.type === "form-urlencoded" && [form.fields[0]!.key, form.fields[0]!.value]).toEqual(
      ["v1", "env.test"],
    );
    const multi = resolveRequest(
      newRequestDef({
        body: {
          type: "multipart",
          fields: [
            { ...newKeyValue("a", "{{host}}"), kind: "text" },
            { ...newKeyValue("f", "{{host}}.png"), kind: "file", filePath: "/x" },
            { ...newKeyValue("off", "{{host}}", false), kind: "text" },
          ],
        },
      }),
      ctx,
    ).request.body;
    expect(multi.type === "multipart" && multi.fields.map((f) => f.value)).toEqual([
      "env.test",
      "{{host}}.png",
      "{{host}}",
    ]);
    const gql = resolveRequest(
      newRequestDef({
        body: {
          type: "graphql",
          query: "{{path}}",
          variables: '{"h":"{{host}}"}',
          operationName: "{{version}}",
        },
      }),
      ctx,
    ).request.body;
    expect(gql).toEqual({
      type: "graphql",
      query: "/users",
      variables: '{"h":"env.test"}',
      operationName: "v1",
    });
    const gqlNoOp = resolveRequest(
      newRequestDef({ body: { type: "graphql", query: "q", variables: "" } }),
      ctx,
    ).request.body;
    expect(gqlNoOp).toEqual({ type: "graphql", query: "q", variables: "" });
    expect(resolveRequest(newRequestDef(), ctx).request.body).toEqual({ type: "none" });
  });

  it("resolves basic and API key auth", () => {
    expect(
      resolveRequest(
        newRequestDef({ auth: { type: "basic", username: "{{version}}", password: "{{token}}" } }),
        ctx,
      ).request.auth,
    ).toEqual({ type: "basic", username: "v1", password: "t0k3n" });
    expect(
      resolveRequest(
        newRequestDef({
          auth: { type: "apikey", key: "{{version}}", value: "{{token}}", in: "query" },
        }),
        ctx,
      ).request.auth,
    ).toEqual({ type: "apikey", key: "v1", value: "t0k3n", in: "query" });
    expect(resolveRequest(newRequestDef({ auth: { type: "inherit" } }), ctx).request.auth).toEqual({
      type: "inherit",
    });
  });

  it("resolves inherited auth on its own", () => {
    expect(resolveAuthVariables({ type: "bearer", token: "{{token}}" }, ctx)).toEqual({
      auth: { type: "bearer", token: "t0k3n" },
      unresolved: [],
      secrets: ["t0k3n"],
    });
    expect(
      resolveAuthVariables({ type: "basic", username: "{{x}}", password: "p" }, ctx),
    ).toMatchObject({
      auth: { type: "basic", username: "{{x}}", password: "p" },
      unresolved: ["x"],
    });
    expect(
      resolveAuthVariables({ type: "apikey", key: "k", value: "{{token}}", in: "header" }, ctx)
        .auth,
    ).toEqual({
      type: "apikey",
      key: "k",
      value: "t0k3n",
      in: "header",
    });
    expect(resolveAuthVariables(undefined, ctx).auth).toBeUndefined();
  });
});
