import { describe, expect, it } from "vitest";
import {
  mergeSecretValues,
  newId,
  PullQuerySchema,
  PushRequestSchema,
  stripSecretValues,
  type EnvVariable,
} from "../src/index.js";

const v = (key: string, value: string, secret: boolean, id = newId()): EnvVariable => ({
  id,
  key,
  value,
  enabled: true,
  secret,
});

describe("sync helpers", () => {
  it("strips secret values before they leave the device and merges them back after a pull", () => {
    const token = v("token", "s3cret", true);
    const host = v("host", "api.test", false);
    const stripped = stripSecretValues([token, host]);
    expect(stripped.map((x) => x.value)).toEqual(["", "api.test"]);
    const remote = [{ ...stripped[0]!, key: "renamed" }, stripped[1]!, v("new", "", true)];
    expect(mergeSecretValues(remote, [token, host]).map((x) => [x.key, x.value])).toEqual([
      ["renamed", "s3cret"],
      ["host", "api.test"],
      ["new", ""],
    ]);
  });

  it("validates push requests and pull queries", () => {
    const ws = newId();
    const ok = PushRequestSchema.safeParse({
      workspaceId: ws,
      changes: [
        {
          entity: "item",
          id: newId(),
          baseVersion: 0,
          deleted: false,
          data: { workspaceId: ws, parentId: null, kind: "collection", name: "C", sortOrder: 1 },
        },
        {
          entity: "environment",
          id: newId(),
          baseVersion: 2,
          deleted: true,
          data: { workspaceId: ws, name: "Dev", variables: [] },
        },
      ],
    });
    expect(ok.success).toBe(true);
    expect(PushRequestSchema.safeParse({ workspaceId: ws, changes: [] }).success).toBe(false);
    expect(
      PushRequestSchema.safeParse({
        workspaceId: ws,
        changes: [{ entity: "user", id: newId(), baseVersion: 0, deleted: false, data: {} }],
      }).success,
    ).toBe(false);
    expect(PullQuerySchema.parse({ workspaceId: ws, since: "5" })).toEqual({
      workspaceId: ws,
      since: 5,
      limit: 1000,
    });
    expect(PullQuerySchema.safeParse({ workspaceId: ws, limit: "5000" }).success).toBe(false);
  });
});
