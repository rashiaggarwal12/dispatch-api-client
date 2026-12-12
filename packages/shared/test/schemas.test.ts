import { describe, expect, it } from "vitest";
import {
  EnvironmentSchema,
  ItemSchema,
  RequestDefSchema,
  SendRequestInputSchema,
  newId,
  newKeyValue,
  newRequestDef,
} from "../src/index.js";

describe("schemas", () => {
  it("accepts a default request definition", () => {
    const def = newRequestDef({ url: "https://example.com" });
    expect(RequestDefSchema.parse(def)).toEqual(def);
    expect(def.settings).toEqual({
      timeoutMs: 30000,
      followRedirects: true,
      maxRedirects: 10,
      verifyTls: true,
    });
  });

  it("accepts every body type", () => {
    const bodies = [
      { type: "none" },
      { type: "json", text: "{}" },
      { type: "text", text: "hi", contentType: "text/csv" },
      { type: "form-urlencoded", fields: [newKeyValue("a", "1")] },
      { type: "multipart", fields: [{ ...newKeyValue("f", ""), kind: "file", filePath: "/x" }] },
      { type: "graphql", query: "{ a }", variables: "{}", operationName: "Q" },
    ];
    for (const body of bodies) {
      expect(RequestDefSchema.safeParse(newRequestDef({ body: body as never })).success).toBe(true);
    }
  });

  it("rejects an unknown method and an unknown body type", () => {
    expect(RequestDefSchema.safeParse({ ...newRequestDef(), method: "FETCH" }).success).toBe(false);
    expect(
      RequestDefSchema.safeParse({ ...newRequestDef(), body: { type: "xml", text: "" } }).success,
    ).toBe(false);
  });

  it("validates item name length and kinds", () => {
    const base = {
      id: newId(),
      workspaceId: null,
      parentId: null,
      kind: "collection",
      name: "API",
      sortOrder: 1,
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    };
    expect(ItemSchema.safeParse(base).success).toBe(true);
    expect(ItemSchema.safeParse({ ...base, name: "" }).success).toBe(false);
    expect(ItemSchema.safeParse({ ...base, name: "x".repeat(201) }).success).toBe(false);
    expect(ItemSchema.safeParse({ ...base, kind: "workspace" }).success).toBe(false);
  });

  it("requires the secret flag on environment variables", () => {
    const env = {
      id: newId(),
      workspaceId: null,
      name: "Dev",
      variables: [{ ...newKeyValue("token", "abc"), secret: true }],
      version: 0,
      updatedAt: new Date().toISOString(),
      deleted: false,
    };
    expect(EnvironmentSchema.safeParse(env).success).toBe(true);
    expect(
      EnvironmentSchema.safeParse({ ...env, variables: [newKeyValue("a", "b")] }).success,
    ).toBe(false);
  });

  it("requires a uuid execution id for send input", () => {
    expect(
      SendRequestInputSchema.safeParse({ executionId: "nope", request: newRequestDef() }).success,
    ).toBe(false);
    expect(
      SendRequestInputSchema.safeParse({ executionId: newId(), request: newRequestDef() }).success,
    ).toBe(true);
  });
});
