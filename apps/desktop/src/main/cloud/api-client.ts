import type { InviteInfo, Role } from "../../common/cloud";
import { OfflineError, type SyncApi } from "../sync/engine";

export type MeResponse = {
  id: string;
  displayName: string;
  email: string;
  workspaces: { id: string; name: string; ownerId: string; createdAt: string; role: Role }[];
};

export type WorkspaceInfo = { id: string; name: string; ownerId: string; createdAt: string };
export type MemberInfo = { workspaceId: string; userId: string; role: Role; joinedAt: string };

/** An error answer from the API, in its `{ error: { code, message } }` format. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type CloudApi = SyncApi & {
  me: () => Promise<MeResponse>;
  createWorkspace: (name: string) => Promise<WorkspaceInfo>;
  renameWorkspace: (id: string, name: string) => Promise<WorkspaceInfo>;
  deleteWorkspace: (id: string) => Promise<void>;
  createInvite: (
    workspaceId: string,
    email: string,
    role: Exclude<Role, "owner">,
  ) => Promise<InviteInfo>;
  acceptInvite: (token: string) => Promise<MemberInfo>;
  setMemberRole: (workspaceId: string, userId: string, role: Role) => Promise<MemberInfo>;
  removeMember: (workspaceId: string, userId: string) => Promise<void>;
  graphql: <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;
};

const TIMEOUT_MS = 20_000;

/**
 * The Dispatch API over HTTPS, called from the main process with the user's access token. User
 * requests never go through here, only the app's own API calls.
 */
export function createHttpApi(opts: {
  baseUrl: string;
  token: () => Promise<string | null>;
  fetch?: typeof fetch;
}): CloudApi {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await opts.token();
    if (!token) throw new ApiError("UNAUTHENTICATED", "You're signed out. Sign in to sync.", 401);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new OfflineError();
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Fall through to the generic error below.
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        err?.code ?? "INTERNAL",
        err?.message ?? `The sync server answered ${res.status}.`,
        res.status,
      );
    }
    return json as T;
  }

  const enc = encodeURIComponent;
  return {
    me: () => call("GET", "/api/v1/me"),
    createWorkspace: (name) => call("POST", "/api/v1/workspaces", { name }),
    renameWorkspace: (id, name) => call("PATCH", `/api/v1/workspaces/${enc(id)}`, { name }),
    deleteWorkspace: (id) => call("DELETE", `/api/v1/workspaces/${enc(id)}`),
    createInvite: (workspaceId, email, role) =>
      call("POST", `/api/v1/workspaces/${enc(workspaceId)}/invites`, { email, role }),
    acceptInvite: (token) => call("POST", `/api/v1/invites/${enc(token)}/accept`),
    setMemberRole: (workspaceId, userId, role) =>
      call("PATCH", `/api/v1/workspaces/${enc(workspaceId)}/members/${enc(userId)}`, { role }),
    removeMember: (workspaceId, userId) =>
      call("DELETE", `/api/v1/workspaces/${enc(workspaceId)}/members/${enc(userId)}`),
    push: (req) => call("POST", "/api/v1/sync/push", req),
    pull: (q) =>
      call(
        "GET",
        `/api/v1/sync/pull?workspaceId=${enc(q.workspaceId)}&since=${q.since}&limit=${q.limit}`,
      ),
    graphql: async <T>(query: string, variables?: Record<string, unknown>) => {
      const res = await call<{
        data: T | null;
        errors?: { message: string; extensions?: { code?: string } }[];
      }>("POST", "/graphql", { query, ...(variables ? { variables } : {}) });
      const first = res.errors?.[0];
      if (first) throw new ApiError(first.extensions?.code ?? "INTERNAL", first.message, 200);
      return res.data as T;
    },
  };
}
