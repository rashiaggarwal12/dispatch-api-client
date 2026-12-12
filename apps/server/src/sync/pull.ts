import type { PullQuery, PullResponse } from "@dispatch/shared";
import type { Repository } from "../db/types.js";
import type { AuthUser } from "../auth/verifier.js";
import { requireRole } from "../services/workspaces.js";

/** Rows changed since `since`, oldest first, tombstones included. */
export async function pull(repo: Repository, user: AuthUser, q: PullQuery): Promise<PullResponse> {
  // The membership check and the read run side by side; rows are only returned if it passes.
  const [, rows] = await Promise.all([
    requireRole(repo, q.workspaceId, user.id, "viewer"),
    repo.pull(q.workspaceId, q.since, q.limit + 1),
  ]);
  const hasMore = rows.length > q.limit;
  const changes = hasMore ? rows.slice(0, q.limit) : rows;
  return { changes, nextSince: changes.at(-1)?.seq ?? q.since, hasMore };
}
