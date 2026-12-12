import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { MASK, newId, newKeyValue, newRequestDef, type Item } from "@dispatch/shared";
import { HttpEngine } from "../src/main/http/engine";
import { cachedSchema, fetchSchema } from "../src/main/http/graphql-schema";
import { prepareSend, sendRequest, variableContext } from "../src/main/http/send";
import { LogMasker } from "../src/main/log-mask";
import { openLocalStore, type LocalStore } from "../src/main/store";

let echo: EchoServer;
const engine = new HttpEngine({ version: "1.0.0" });

beforeAll(async () => {
  echo = await startEchoServer();
});
afterAll(async () => {
  await echo.close();
});

const v = (key: string, value: string, secret = false) => ({
  ...newKeyValue(key, value),
  secret,
});

async function withEnv(): Promise<{ store: LocalStore; collection: Item; request: Item }> {
  const store = await openLocalStore(null);
  const globals = store.environments.globals();
  store.environments.save({
    ...globals,
    variables: [v("baseUrl", "http://wrong.invalid"), v("who", "globals"), v("g", "G")],
  });
  const env = store.environments.create("Dev");
  store.environments.save({
    ...env,
    variables: [v("baseUrl", echo.httpUrl), v("token", "tok-secret-123", true)],
  });
  store.environments.setActiveId(env.id);
  const c = store.items.createCollection("C");
  const collection = store.items.save({
    ...c,
    variables: [newKeyValue("who", "collection")],
    auth: { type: "bearer", token: "{{token}}" },
  });
  const request = store.items.save({
    id: newId(),
    workspaceId: null,
    parentId: c.id,
    kind: "request",
    name: "r",
    sortOrder: 1,
    request: newRequestDef({
      url: "{{baseUrl}}/echo?who={{who}}&g={{g}}&m={{missing}}",
      auth: { type: "inherit" },
    }),
    version: 0,
    updatedAt: "",
    deleted: false,
  });
  return { store, collection, request };
}

describe("variable resolution on send", () => {
  it("uses environment, then collection, then globals", async () => {
    const { store, request } = await withEnv();
    const ctx = variableContext(store, request.id);
    expect(ctx.scopes.map((s) => s.name)).toEqual(["Dev", "C", "Globals"]);
    const prepared = prepareSend(store, request.request!, request.id);
    expect(prepared.request.url).toBe(`${echo.httpUrl}/echo?who=collection&g=G&m={{missing}}`);
    expect(prepared.unresolved).toEqual(["missing"]);
    expect(prepared.parentAuths).toEqual([{ type: "bearer", token: "tok-secret-123" }]);
    expect(prepared.secrets).toContain("tok-secret-123");
  });

  it("uses only globals for a scratch request with no active environment", async () => {
    const { store } = await withEnv();
    store.environments.setActiveId(null);
    const prepared = prepareSend(store, newRequestDef({ url: "{{baseUrl}}/{{who}}" }), null);
    expect(prepared.request.url).toBe("http://wrong.invalid/globals");
  });

  it("sends the resolved request, runs assertions and masks secrets in history", async () => {
    const { store, request } = await withEnv();
    const def = {
      ...request.request!,
      assertions: [
        {
          id: newId(),
          enabled: true,
          source: "status" as const,
          operator: "eq" as const,
          expected: "200",
        },
        {
          id: newId(),
          enabled: true,
          source: "jsonpath" as const,
          path: "$.query.who",
          operator: "eq" as const,
          expected: "collection",
        },
        {
          id: newId(),
          enabled: true,
          source: "status" as const,
          operator: "eq" as const,
          expected: "404",
        },
      ],
    };
    const seen: string[][] = [];
    const result = await sendRequest(
      { engine, store, onSecrets: (s) => seen.push(s) },
      { executionId: newId(), request: def, itemId: request.id },
    );
    expect(result.response?.status).toBe(200);
    expect(result.unresolvedVariables).toEqual(["missing"]);
    expect(result.assertions.map((a) => a.passed)).toEqual([true, true, false]);
    expect(result.assertions[2]?.message).toMatch(/but got 200/);
    expect(seen[0]).toContain("tok-secret-123");

    // The echo server sends the token back in its body; history must not keep it anywhere.
    const entry = store.history.get(store.history.list()[0]!.id)!;
    const stored = JSON.stringify(entry);
    expect(stored).not.toContain("tok-secret-123");
    const body = Buffer.from(entry.result.response!.bodyBase64, "base64").toString("utf8");
    expect(body).toContain(MASK);
    expect(entry.request.url).toContain(echo.httpUrl);
  });

  it("returns errors without assertions when the request fails", async () => {
    const { store } = await withEnv();
    const result = await sendRequest(
      { engine, store },
      {
        executionId: newId(),
        request: newRequestDef({
          url: "notaurl",
          assertions: [
            { id: newId(), enabled: true, source: "status", operator: "eq", expected: "200" },
          ],
        }),
      },
    );
    expect(result.ok).toBe(false);
    expect(result.assertions).toEqual([]);
    expect(store.history.count()).toBe(1);
  });
});

describe("GraphQL schema fetch", () => {
  it("introspects the echo server and caches the schema per URL", async () => {
    const store = await openLocalStore(null);
    const url = `${echo.httpUrl}/graphql`;
    expect(cachedSchema(store, url)).toBeNull();
    const res = await fetchSchema(
      { engine, store },
      { executionId: newId(), request: newRequestDef({ url }) },
    );
    expect(res.ok).toBe(true);
    const types = JSON.stringify(res.ok ? res.introspection : null);
    expect(types).toContain('"name":"User"');
    expect(cachedSchema(store, url)?.ok).toBe(true);
    expect(store.history.count()).toBe(0);
  });

  it("explains failures", async () => {
    const store = await openLocalStore(null);
    const notJson = await fetchSchema(
      { engine, store },
      { executionId: newId(), request: newRequestDef({ url: `${echo.httpUrl}/image.png` }) },
    );
    expect(notJson).toMatchObject({ ok: false });
    const bad = await fetchSchema(
      { engine, store },
      { executionId: newId(), request: newRequestDef({ url: "bad url" }) },
    );
    expect(bad).toMatchObject({ ok: false });
    const noSchema = await fetchSchema(
      { engine, store },
      { executionId: newId(), request: newRequestDef({ url: `${echo.httpUrl}/echo` }) },
    );
    expect(noSchema).toMatchObject({
      ok: false,
      message: expect.stringMatching(/without a schema/),
    });
  });
});

describe("LogMasker", () => {
  it("masks secret values and sensitive headers in strings, errors and objects", () => {
    const m = new LogMasker();
    m.add(["tok-secret-123", "ab"]);
    expect(m.mask("sent tok-secret-123 to x")).toBe(`sent ${MASK} to x`);
    expect(m.mask("Authorization: Bearer abc")).toBe(`Authorization: ${MASK}`);
    expect(m.mask("ab stays")).toBe("ab stays");
    expect((m.mask(new Error("bad tok-secret-123")) as Error).message).toBe(`bad ${MASK}`);
    expect(m.mask({ cookie: "c=1", nested: ["tok-secret-123"], n: 3 })).toEqual({
      cookie: MASK,
      nested: [MASK],
      n: 3,
    });
  });

  it("keeps a bounded number of secrets", () => {
    const m = new LogMasker();
    m.add(Array.from({ length: 1005 }, (_, i) => `secret-${i}`));
    expect(m.mask("secret-0")).toBe("secret-0");
    expect(m.mask("secret-1004")).toBe(MASK);
  });
});
