import { describe, expect, it } from "vitest";
import { newId, type SyncChange } from "@dispatch/shared";
import { collectionChange, requestChange, setup, type TestUser } from "./helpers.js";

const OVERVIEW = /* GraphQL */ `
  query Overview($id: ID!) {
    workspace(id: $id) {
      id
      name
      myRole
      members {
        role
        user {
          id
          displayName
          email
        }
      }
      collections {
        id
        name
        requestCount
        folderCount
        updatedBy {
          displayName
        }
      }
      activity(limit: 50) {
        summary
        actor {
          displayName
        }
      }
      stats {
        collections
        requests
        environments
        members
      }
    }
  }
`;

type Overview = {
  workspace: {
    name: string;
    myRole: string;
    members: { role: string; user: { displayName: string } }[];
    collections: {
      name: string;
      requestCount: number;
      folderCount: number;
      updatedBy: { displayName: string } | null;
    }[];
    activity: { summary: string }[];
    stats: Record<string, number>;
  } | null;
};

async function seeded(collections: number) {
  const ctx = await setup();
  const owner = await ctx.user("riya@x.test");
  const ws = (await owner.call("POST", "/api/v1/workspaces", { name: "Team" })).json() as {
    id: string;
  };
  // A few members, so member and actor lookups have more than one user to batch.
  const members: TestUser[] = [];
  for (const name of ["a", "b", "c"]) {
    const m = await ctx.user(`${name}@x.test`);
    const invite = (
      await owner.call("POST", `/api/v1/workspaces/${ws.id}/invites`, {
        email: m.email,
        role: "editor",
      })
    ).json() as { token: string };
    await m.call("POST", `/api/v1/invites/${invite.token}/accept`);
    members.push(m);
  }
  for (let i = 0; i < collections; i++) {
    const col = collectionChange(ws.id, `Collection ${i}`);
    const folder: SyncChange = {
      entity: "item",
      id: newId(),
      baseVersion: 0,
      deleted: false,
      data: { workspaceId: ws.id, parentId: col.id, kind: "folder", name: "Folder", sortOrder: 1 },
    };
    const author = members[i % members.length] ?? owner;
    await author.call("POST", "/api/v1/sync/push", {
      workspaceId: ws.id,
      changes: [col, folder, requestChange(ws.id, col.id), requestChange(ws.id, folder.id)],
    });
  }
  return { ...ctx, owner, members, ws };
}

describe("graphql", () => {
  it("answers me and the workspace overview", async () => {
    const { owner, ws } = await seeded(2);
    const me = await owner.gql("{ me { id displayName email } }");
    expect(me).toEqual({
      data: { me: { id: owner.id, displayName: "riya", email: "riya@x.test" } },
    });

    const res = await owner.gql(OVERVIEW, { id: ws.id });
    expect(res.errors).toBeUndefined();
    const w = (res.data as Overview).workspace;
    expect(w).toMatchObject({
      name: "Team",
      myRole: "OWNER",
      stats: { collections: 2, requests: 4, environments: 0, members: 4 },
    });
    expect(w?.members.map((m) => m.role).sort()).toEqual(["EDITOR", "EDITOR", "EDITOR", "OWNER"]);
    expect(w?.collections).toEqual([
      {
        id: expect.any(String),
        name: "Collection 0",
        requestCount: 2,
        folderCount: 1,
        updatedBy: { displayName: "a" },
      },
      {
        id: expect.any(String),
        name: "Collection 1",
        requestCount: 2,
        folderCount: 1,
        updatedBy: { displayName: "b" },
      },
    ]);
    expect(w?.activity.map((a) => a.summary)).toEqual(["b synced 4 changes", "a synced 4 changes"]);
  });

  it("returns null for workspaces the caller isn't in", async () => {
    const { user, ws } = await seeded(1);
    const stranger = await user("stranger@x.test");
    expect((await stranger.gql(OVERVIEW, { id: ws.id })).data).toEqual({ workspace: null });
    expect((await stranger.gql(OVERVIEW, { id: newId() })).data).toEqual({ workspace: null });
    expect((await stranger.gql(OVERVIEW, { id: "nope" })).data).toEqual({ workspace: null });
  });

  it("needs a valid token", async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/graphql",
      payload: { query: "{ me { id } }" },
    });
    expect(res.json().errors[0].extensions.code).toBe("UNAUTHENTICATED");
  });

  it("renames workspaces and changes roles with the same rules as REST", async () => {
    const { owner, members, ws } = await seeded(0);
    const [a] = members as [TestUser];
    const rename = await owner.gql(
      `mutation($id: ID!) { renameWorkspace(id: $id, name: "New") { name myRole } }`,
      {
        id: ws.id,
      },
    );
    expect(rename.data).toEqual({ renameWorkspace: { name: "New", myRole: "OWNER" } });
    const empty = await owner.gql(
      `mutation($id: ID!) { renameWorkspace(id: $id, name: " ") { name } }`,
      { id: ws.id },
    );
    expect(empty.errors?.[0]?.extensions?.code).toBe("VALIDATION_ERROR");
    const denied = await a.gql(
      `mutation($id: ID!) { renameWorkspace(id: $id, name: "Mine") { name } }`,
      { id: ws.id },
    );
    expect(denied.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");

    const role = await owner.gql(
      `mutation($w: ID!, $u: ID!) { updateMemberRole(workspaceId: $w, userId: $u, role: VIEWER) { role user { id } } }`,
      { w: ws.id, u: a.id },
    );
    expect(role.data).toEqual({ updateMemberRole: { role: "VIEWER", user: { id: a.id } } });
  });

  it("rejects queries nested deeper than 6 levels", async () => {
    const { owner, ws } = await seeded(0);
    const ok = `query($id: ID!) { workspace(id: $id) { collections { updatedBy { id } } } }`;
    expect((await owner.gql(ok, { id: ws.id })).errors).toBeUndefined();
    // The app schema has no cycles, but introspection types do (outside production).
    const deep =
      "{ __schema { types { fields { type { ofType { ofType { ofType { name } } } } } } } }";
    const res = await owner.gql(deep);
    expect(res.data).toBeNull();
    expect(res.errors?.[0]?.message).toMatch(/depth/i);
  });

  it("disables introspection in production only", async () => {
    const query = "{ __schema { types { name } } }";
    const dev = await setup();
    expect((await (await dev.user("a@x.test")).gql(query)).errors).toBeUndefined();
    const prod = await setup({ production: true });
    const res = await (await prod.user("a@x.test")).gql(query);
    expect(res.errors?.[0]?.message).toMatch(/introspection/i);
  });

  it("loads an overview of 10 collections with the same number of queries as 2 (no N+1)", async () => {
    const small = await seeded(2);
    const large = await seeded(10);
    const count = async (ctx: Awaited<ReturnType<typeof seeded>>) => {
      ctx.repo.resetCalls();
      const res = await ctx.owner.gql(OVERVIEW, { id: ctx.ws.id });
      expect(res.errors).toBeUndefined();
      return { total: ctx.repo.callCount, byMethod: Object.fromEntries(ctx.repo.calls) };
    };
    const a = await count(small);
    const b = await count(large);
    expect((b.byMethod as Record<string, number>).collectionCounts).toBe(1);
    expect(b.total).toBe(a.total);
    // getMember, getWorkspace, listMembers, listCollections, listActivity, workspaceStats,
    // one batched profile lookup and one batched count lookup.
    expect(b.total).toBeLessThanOrEqual(8);
  });
});
