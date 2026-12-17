import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { MASK, newId, newKeyValue, newRequestDef, type Capture, type Item } from "@dispatch/shared";
import { HttpEngine } from "../src/main/http/engine";
import { cachedSchema, fetchSchema } from "../src/main/http/graphql-schema";
import { prepareSend, sendRequest, variableContext, type SendDeps } from "../src/main/http/send";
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

  it("masks a secret used in the URL in the history entry's final URL", async () => {
    const { store } = await withEnv();
    await sendRequest(
      { engine, store },
      {
        executionId: newId(),
        request: newRequestDef({ url: "{{baseUrl}}/echo?api_key={{token}}" }),
        itemId: null,
      },
    );
    const entry = store.history.get(store.history.list()[0]!.id)!;
    expect(entry.result.response?.finalUrl).toBe(`${echo.httpUrl}/echo?api_key=${MASK}`);
    expect(JSON.stringify(entry)).not.toContain("tok-secret-123");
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

describe("request chaining", () => {
  const capture = (variable: string, path: string, extra: Partial<Capture> = {}): Capture => ({
    id: newId(),
    enabled: true,
    source: "jsonpath",
    path,
    variable,
    ...extra,
  });
  const send = (
    store: LocalStore,
    url: string,
    captures: Capture[],
    deps: Partial<SendDeps> = {},
  ) =>
    sendRequest(
      { engine, store, ...deps },
      { executionId: newId(), request: newRequestDef({ url, captures }), itemId: null },
    );
  const dev = (store: LocalStore) => store.environments.get(store.environments.getActiveId()!)!;
  const value = (store: LocalStore, key: string, envId = dev(store).id) =>
    store.environments.get(envId)!.variables.find((x) => x.key === key);

  it("saves captured values into the active environment for the next request", async () => {
    const { store } = await withEnv();
    const first = await send(store, `${echo.httpUrl}/echo?userId=42&name=Ada`, [
      capture("userId", "$.query.userId"),
      capture("missing", "$.query.nope"),
    ]);
    expect(first.captures).toEqual([
      expect.objectContaining({ variable: "userId", saved: true, value: "42" }),
      expect.objectContaining({ variable: "missing", saved: false }),
    ]);
    expect(first.captures?.[0]?.message).toBe('Saved {{userId}} in "Dev"');
    expect(value(store, "userId")).toMatchObject({ value: "42", enabled: true, secret: false });
    expect(value(store, "missing")).toBeUndefined();

    const second = await send(store, `${echo.httpUrl}/echo?got={{userId}}`, []);
    expect(second.request.url).toContain("got=42");
    expect(second.captures).toBeUndefined();
  });

  it("uses Globals when no environment is active, and updates an existing variable", async () => {
    const { store } = await withEnv();
    store.environments.setActiveId(null);
    const globalsId = store.environments.globals().id;
    await send(store, `${echo.httpUrl}/echo?who=captured`, [capture("who", "$.query.who")]);
    const who = store.environments.globals().variables.filter((x) => x.key === "who");
    expect(who).toEqual([expect.objectContaining({ value: "captured" })]);
    expect(value(store, "who", globalsId)?.value).toBe("captured");
  });

  it("keeps a secret variable secret and masks its value in results and history", async () => {
    const { store } = await withEnv();
    const seen: string[][] = [];
    const result = await send(
      store,
      `${echo.httpUrl}/echo?t=new-token-777&s=made-secret-555`,
      [capture("token", "$.query.t"), capture("fresh", "$.query.s", { secret: true })],
      { onSecrets: (v) => seen.push(v) },
    );
    expect(result.captures?.map((c) => c.value)).toEqual([MASK, MASK]);
    expect(value(store, "token")).toMatchObject({ value: "new-token-777", secret: true });
    expect(value(store, "fresh")).toMatchObject({ value: "made-secret-555", secret: true });
    expect(seen.flat()).toEqual(expect.arrayContaining(["new-token-777", "made-secret-555"]));
    const stored = JSON.stringify(store.history.get(store.history.list()[0]!.id));
    expect(stored).not.toContain("new-token-777");
    expect(stored).not.toContain("made-secret-555");
    // Secret values never reach the synced data column.
    expect(JSON.stringify(store.db.all("SELECT data FROM environments"))).not.toContain(
      "new-token-777",
    );
  });

  it("saves only when a value changed and tells sync about workspace environments", async () => {
    const { store } = await withEnv();
    const notified: string[] = [];
    const edit = { notify: (ws: string) => notified.push(ws) };
    const url = `${echo.httpUrl}/echo?id=1`;
    await send(store, url, [capture("id", "$.query.id")], { captureEdit: edit });
    const after = dev(store).updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await send(store, url, [capture("id", "$.query.id")], { captureEdit: edit });
    expect(dev(store).updatedAt).toBe(after);
    expect(notified).toEqual([]); // a Personal environment has nothing to sync

    const ws = newId();
    const team = store.environments.save({ ...store.environments.create("Team"), workspaceId: ws });
    store.environments.scope = ws;
    store.environments.setActiveId(team.id);
    await send(store, url, [capture("id", "$.query.id")], { captureEdit: edit });
    expect(value(store, "id", team.id)?.value).toBe("1");
    expect(notified).toEqual([ws]);
  });

  it("reports captures as not saved when the user may not edit the environment", async () => {
    const { store } = await withEnv();
    const result = await send(store, `${echo.httpUrl}/echo?id=9`, [capture("id", "$.query.id")], {
      captureEdit: {
        guard: () => {
          throw new Error("Viewers can't edit this workspace.");
        },
      },
    });
    expect(result.captures).toEqual([
      expect.objectContaining({
        saved: false,
        message: "{{id}} wasn't saved: Viewers can't edit this workspace.",
      }),
    ]);
    expect(value(store, "id")).toBeUndefined();
  });

  it("runs no captures for a failed request or disabled captures", async () => {
    const { store } = await withEnv();
    const failed = await send(store, "notaurl", [capture("x", "$.a")]);
    expect(failed.captures).toBeUndefined();
    const off = await send(store, `${echo.httpUrl}/echo?a=1`, [
      capture("a", "$.query.a", { enabled: false }),
    ]);
    expect(off.captures).toBeUndefined();
    expect(value(store, "a")).toBeUndefined();
  });

  it("opens history entries saved before request chaining with no captures", async () => {
    const { store } = await withEnv();
    await send(store, `${echo.httpUrl}/echo`, []);
    const id = store.history.list()[0]!.id;
    const row = store.db.get<{ request: string }>("SELECT request FROM history WHERE id = ?", [
      id,
    ])!;
    const { captures: _c, ...old } = JSON.parse(row.request) as Record<string, unknown>;
    store.db.run("UPDATE history SET request = ? WHERE id = ?", [JSON.stringify(old), id]);
    expect(store.history.get(id)?.request.captures).toEqual([]);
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
