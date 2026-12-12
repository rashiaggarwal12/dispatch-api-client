import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { newId, newKeyValue, newRequestDef, type RequestDef } from "@dispatch/shared";
import { HttpEngine } from "../src/main/http/engine";

let echo: EchoServer;
const engine = new HttpEngine({ version: "1.2.3" });

beforeAll(async () => {
  echo = await startEchoServer();
});
afterAll(async () => {
  await echo.close();
});

type Echoed = {
  method: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: string;
};

async function send(def: Partial<RequestDef>, parentAuths?: RequestDef["auth"][]): Promise<Echoed> {
  const r = await engine.execute(
    newId(),
    newRequestDef({ method: "POST", url: `${echo.httpUrl}/echo`, ...def }),
    parentAuths ? { parentAuths } : {},
  );
  expect(r.error).toBeUndefined();
  return JSON.parse(Buffer.from(r.response!.bodyBase64, "base64").toString("utf8")) as Echoed;
}

describe("HttpEngine bodies", () => {
  it("sends form-urlencoded fields", async () => {
    const e = await send({
      body: {
        type: "form-urlencoded",
        fields: [newKeyValue("name", "Ada Lovelace"), newKeyValue("off", "x", false)],
      },
    });
    expect(e.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(e.body).toBe("name=Ada+Lovelace");
  });

  it("sends multipart text and file fields with a boundary", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dispatch-mp-"));
    const file = join(dir, "hello.txt");
    writeFileSync(file, "file contents");
    const e = await send({
      body: {
        type: "multipart",
        fields: [
          { ...newKeyValue("title", "hi"), kind: "text" },
          { ...newKeyValue("upload", ""), kind: "file", filePath: file },
          { ...newKeyValue("nofile", ""), kind: "file" },
          { ...newKeyValue("off", "x", false), kind: "text" },
        ],
      },
    });
    const type = e.headers["content-type"]!;
    expect(type).toMatch(/^multipart\/form-data; boundary=/);
    const boundary = type.split("boundary=")[1]!;
    expect(e.body).toContain(`--${boundary}`);
    expect(e.body).toContain('name="title"\r\n\r\nhi');
    expect(e.body).toContain('name="upload"; filename="hello.txt"');
    expect(e.body).toContain("file contents");
    expect(e.body).not.toContain('name="nofile"');
    expect(e.body).not.toContain('name="off"');
  });

  it("reports a multipart file that can't be read", async () => {
    const r = await engine.execute(
      newId(),
      newRequestDef({
        method: "POST",
        url: `${echo.httpUrl}/echo`,
        body: {
          type: "multipart",
          fields: [{ ...newKeyValue("f", ""), kind: "file", filePath: join(tmpdir(), "nope-404") }],
        },
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/Could not read the file for field "f" \(ENOENT\)/);
  });

  it("sends a GraphQL body as JSON", async () => {
    const e = await send({
      body: { type: "graphql", query: "{ hello }", variables: '{"a":1}', operationName: "" },
    });
    expect(e.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(e.body)).toEqual({ query: "{ hello }", variables: { a: 1 } });
  });

  it("runs a GraphQL query against a real GraphQL server", async () => {
    const r = await engine.execute(
      newId(),
      newRequestDef({
        method: "POST",
        url: `${echo.httpUrl}/graphql`,
        body: { type: "graphql", query: "{ __typename }", variables: "" },
      }),
    );
    expect(r.response?.status).toBe(200);
    const json = JSON.parse(Buffer.from(r.response!.bodyBase64, "base64").toString("utf8"));
    expect(json).toEqual({ data: { __typename: "Query" } });
  });

  it("fails with a readable message when GraphQL variables aren't JSON", async () => {
    const r = await engine.execute(
      newId(),
      newRequestDef({
        method: "POST",
        url: `${echo.httpUrl}/echo`,
        body: { type: "graphql", query: "{ a }", variables: "{oops" },
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.error).toEqual({ code: "UNKNOWN", message: "GraphQL variables are not valid JSON." });
  });
});

describe("HttpEngine auth", () => {
  it("adds a bearer token", async () => {
    const e = await send({ auth: { type: "bearer", token: "tok" } });
    expect(e.headers["authorization"]).toBe("Bearer tok");
  });

  it("adds basic credentials", async () => {
    const e = await send({ auth: { type: "basic", username: "u", password: "p" } });
    expect(e.headers["authorization"]).toBe(`Basic ${Buffer.from("u:p").toString("base64")}`);
  });

  it("adds an API key header or query param", async () => {
    const h = await send({ auth: { type: "apikey", key: "X-Api-Key", value: "k", in: "header" } });
    expect(h.headers["x-api-key"]).toBe("k");
    const q = await send({
      url: `${echo.httpUrl}/echo?a=1#frag`,
      auth: { type: "apikey", key: "api key", value: "v 1", in: "query" },
    });
    expect(q.query).toEqual({ a: "1", "api key": "v 1" });
    const only = await send({ auth: { type: "apikey", key: "k", value: "v", in: "query" } });
    expect(only.query).toEqual({ k: "v" });
  });

  it("lets a header in the headers table win over auth", async () => {
    const e = await send({
      headers: [newKeyValue("Authorization", "Custom abc")],
      auth: { type: "bearer", token: "tok" },
    });
    expect(e.headers["authorization"]).toBe("Custom abc");
  });

  it("uses the nearest parent auth for inherit", async () => {
    const e = await send({ auth: { type: "inherit" } }, [
      { type: "inherit" },
      { type: "bearer", token: "from-collection" },
    ]);
    expect(e.headers["authorization"]).toBe("Bearer from-collection");
    const none = await send({ auth: { type: "inherit" } });
    expect(none.headers["authorization"]).toBeUndefined();
  });
});

describe("HttpEngine cancel while preparing", () => {
  it("returns cancelled when cancelled before the request goes out", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dispatch-cancel-"));
    const file = join(dir, "big.bin");
    writeFileSync(file, Buffer.alloc(32 * 1024 * 1024));
    const id = newId();
    const running = engine.execute(
      id,
      newRequestDef({
        method: "POST",
        url: `${echo.httpUrl}/echo`,
        body: {
          type: "multipart",
          fields: [{ ...newKeyValue("f", ""), kind: "file", filePath: file }],
        },
      }),
    );
    expect(engine.cancel(id)).toBe(true);
    const r = await running;
    expect(r.cancelled).toBe(true);
    expect(r.error?.code).toBe("CANCELLED");
    expect(engine.inflightCount).toBe(0);
  });
});
